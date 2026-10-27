import { useEffect, useRef, useState } from 'react'
import { NotificationCard } from './components/NotificationToast'
import type { LumaBandStats, NotificationData } from '../shared/types'

const MAX_CARDS = 5
/** 卡片 90 + 间距 12 */
const CARD_SLOT = 102
/** 连续到达的通知 400ms 内只响一声，防止轰炸 */
const SOUND_DEBOUNCE_MS = 400

/** 应用名 → 提示音键 */
const SOUND_KEY_BY_APP: Array<{ test: RegExp; key: string }> = [
  { test: /企业微信|WeCom|WeChatWork/i, key: 'wework' },
  { test: /微信|WeChat|Weixin/i, key: 'wechat' },
  { test: /钉钉|DingTalk/i, key: 'dingtalk' },
  { test: /(^|[^A-Za-z])QQ([^A-Za-z]|$)/i, key: 'qq' }
]

function soundKeyFor(appName: string): string {
  for (const m of SOUND_KEY_BY_APP) {
    if (m.test.test(appName)) return m.key
  }
  return 'default'
}

type LumaMap = Record<number, Record<string, LumaBandStats>>

export default function App() {
  const [stack, setStack] = useState<NotificationData[]>([])
  const [lumaByIndex, setLumaByIndex] = useState<LumaMap>({})
  const cardRefs = useRef(new Map<number, HTMLDivElement>())
  const soundMapRef = useRef<Record<string, string> | null>(null)
  const lastSoundAtRef = useRef(0)
  const audioPoolRef = useRef<HTMLAudioElement[]>([])
  /** 收到过至少一条通知后才会在清空时关闭窗口（避免启动即关） */
  const dirtyRef = useRef(false)

  /** 播放提示音（音量/开关读实时设置；连续通知防重叠） */
  async function playSound(appName: string) {
    try {
      const s = await window.settingsApi.get()
      if (!s.soundEnabled || s.soundVolume <= 0) return
      const now = Date.now()
      if (now - lastSoundAtRef.current < SOUND_DEBOUNCE_MS) return
      lastSoundAtRef.current = now
      if (!soundMapRef.current) {
        soundMapRef.current = await window.settingsApi.soundsMap()
      }
      const url = soundMapRef.current[soundKeyFor(appName)] ?? soundMapRef.current['default']
      if (!url) return
      // 音频对象池复用，避免高频 new Audio
      let audio = audioPoolRef.current.find((a) => a.paused)
      if (!audio) {
        audio = new Audio()
        audioPoolRef.current.push(audio)
      }
      audio.src = url
      audio.volume = s.soundVolume
      audio.play().catch(() => {})
    } catch {
      // 播放失败不影响通知展示
    }
  }

  useEffect(() => {
    const api = window.notiApi
    const offShow = api.onShow((d) => {
      dirtyRef.current = true
      api.received(d.deliveryId)
      playSound(d.appName)
      setStack((prev) => {
        const next = [...prev, d]
        // 超出上限时挤掉最旧的一张（顶部）
        return next.length > MAX_CARDS ? next.slice(next.length - MAX_CARDS) : next
      })
    })
    const offLuma = api.onLuma((payload) => {
      setLumaByIndex((prev) => ({ ...prev, [payload.index]: payload.bands }))
    })
    api.ready()
    return () => {
      offShow()
      offLuma()
    }
  }, [])

  // 堆叠变化后上报布局（卡片矩形 + 总高），主进程对齐窗口与玻璃面板
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const cards = stack.map((n, i) => {
        const el = cardRefs.current.get(n.deliveryId)
        const r = el?.getBoundingClientRect()
        return {
          x: r?.x ?? 12,
          y: r?.y ?? 12 + i * CARD_SLOT,
          width: r?.width ?? 320,
          height: r?.height ?? 90
        }
      })
      const height = 24 + stack.length * CARD_SLOT
      window.notiApi.layout({ cards, height })
      if (stack.length === 0 && dirtyRef.current) {
        window.notiApi.close()
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [stack])

  function removeCard(id: number) {
    setStack((prev) => prev.filter((n) => n.deliveryId !== id))
  }

  return (
    <div
      className="stack-container"
      style={{ height: stack.length * CARD_SLOT }}
    >
      {stack.map((n, i) => (
        <NotificationCard
          key={n.deliveryId}
          data={n}
          index={i}
          luma={lumaByIndex[i]}
          registerRef={(el) => {
            if (el) cardRefs.current.set(n.deliveryId, el)
            else cardRefs.current.delete(n.deliveryId)
          }}
          onDismiss={removeCard}
        />
      ))}
    </div>
  )
}
