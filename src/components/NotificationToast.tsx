import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { LumaBandStats, NotificationData } from '../../shared/types'

const AUTO_HIDE_MS = 5000
const EXIT_ANIM_MS = 300
/** 右滑超过该位移即划掉 */
const SWIPE_THRESHOLD = 90
/** 划掉后的滑出距离 */
const SWIPE_OUT_DX = 460

interface NotificationCardProps {
  data: NotificationData
  index: number
  luma?: Record<string, LumaBandStats>
  registerRef: (el: HTMLDivElement | null) => void
  onDismiss: (id: number) => void
}

/** 各 IM 的头像底色与标识字符 */
const APP_META: Array<{ test: RegExp; bg: string; label: string }> = [
  { test: /企业微信|WeCom|WeChatWork/i, bg: '#0082EF', label: '企' },
  { test: /微信|WeChat|Weixin/i, bg: '#07C160', label: '微' },
  { test: /钉钉|DingTalk|Dingtalk/i, bg: '#1E88E5', label: '钉' },
  { test: /(^|[^A-Za-z])QQ([^A-Za-z]|$)|腾讯QQ/i, bg: '#12B7F5', label: 'Q' }
]

function appMeta(appName: string): { bg: string; label: string } {
  for (const m of APP_META) {
    if (m.test.test(appName)) return { bg: m.bg, label: m.label }
  }
  const ch = appName.trim().charAt(0) || 'N'
  return { bg: '#6B7280', label: ch }
}

function formatTime(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

/** 由该卡片自己的亮度采样计算配色（深色桌面用浅字） */
function lumaStyle(bands?: Record<string, LumaBandStats>): CSSProperties {
  const band = bands?.['0']
  if (!band) return {}
  const luma = 0.299 * band.r + 0.587 * band.g + 0.114 * band.b
  const dark = luma < 128
  return {
    '--noti-title': dark ? 'rgba(255,255,255,0.96)' : 'rgba(17,17,22,0.92)',
    '--noti-body': dark ? 'rgba(255,255,255,0.88)' : 'rgba(17,17,22,0.76)',
    '--noti-tertiary': dark ? 'rgba(255,255,255,0.60)' : 'rgba(17,17,22,0.52)',
    '--noti-title-halo': dark ? '0 0 10px rgba(0,0,0,0.55)' : '0 0 10px rgba(255,255,255,0.55)',
    '--noti-body-halo': dark ? '0 0 8px rgba(0,0,0,0.45)' : '0 0 8px rgba(255,255,255,0.45)',
    '--liquid-glass-tint': dark ? 'rgba(22,22,28,0.16)' : 'rgba(255,255,255,0.30)',
    '--liquid-glass-edge': dark ? 'rgba(255,255,255,0.38)' : 'rgba(255,255,255,0.62)'
  } as CSSProperties
}

export function NotificationCard({
  data,
  index,
  luma,
  registerRef,
  onDismiss
}: NotificationCardProps) {
  const [visible, setVisible] = useState(false)
  const [avatarFailed, setAvatarFailed] = useState(false)
  const [dragDx, setDragDx] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [swipingOut, setSwipingOut] = useState(false)
  const drag = useRef({ startX: 0, active: false, moved: false })
  const hideTimer = useRef<number>(0)
  const exitTimer = useRef<number>(0)

  useEffect(() => {
    setVisible(true)
    hideTimer.current = window.setTimeout(() => beginExit(), AUTO_HIDE_MS)
    return () => {
      window.clearTimeout(hideTimer.current)
      window.clearTimeout(exitTimer.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function beginExit() {
    if (exitTimer.current !== 0 || swipingOut) return
    window.clearTimeout(hideTimer.current)
    setVisible(false)
    window.notiApi.cardHide(index)
    exitTimer.current = window.setTimeout(() => {
      exitTimer.current = 0
      onDismiss(data.deliveryId)
    }, EXIT_ANIM_MS)
  }

  function swipeOut() {
    if (swipingOut) return
    setSwipingOut(true)
    window.clearTimeout(hideTimer.current)
    exitTimer.current = window.setTimeout(() => {
      exitTimer.current = 0
      onDismiss(data.deliveryId)
    }, EXIT_ANIM_MS)
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || swipingOut || exitTimer.current !== 0) return
    drag.current = { startX: e.clientX, active: false, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const st = drag.current
    if (!st.active && st.startX === 0) return
    if (e.buttons === 0) return
    const dx = e.clientX - st.startX
    if (!st.moved && Math.abs(dx) > 6) {
      st.moved = true
    }
    if (st.moved && dx > 0) {
      if (!st.active) {
        st.active = true
        setDragging(true)
        window.notiApi.dragStart(index)
      }
      setDragDx(dx)
    }
  }

  function onPointerUp() {
    const st = drag.current
    if (st.startX === 0) return
    const wasClick = !st.moved
    const dx = dragDx
    st.startX = 0
    st.active = false
    st.moved = false
    if (wasClick) {
      // 未产生位移：视为点击，直接关闭
      beginExit()
      return
    }
    setDragging(false)
    if (dx > SWIPE_THRESHOLD) {
      window.notiApi.dragEnd(index, true)
      setDragDx(SWIPE_OUT_DX)
      swipeOut()
    } else {
      window.notiApi.dragEnd(index, false)
      setDragDx(0)
    }
  }

  const meta = appMeta(data.appName)
  const style: CSSProperties = {
    top: index * 102,
    ...lumaStyle(luma),
    ...(dragDx !== 0
      ? {
          transform: `translateX(${dragDx}px) rotate(${Math.min(6, dragDx * 0.025)}deg)`,
          opacity: swipingOut ? 0 : Math.max(0.35, 1 - dragDx / 500)
        }
      : {})
  }

  return (
    <div
      ref={registerRef}
      className={`noti-card${visible ? ' visible' : ''}`}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      role="alert"
    >
      {/* 玻璃材质由主进程原生面板渲染（nativeBackdrop），这里只负责色调纱与边缘高光 */}
      <span className="lg-tint" />
      <span className="lg-edge" />
      <div className="noti-content">
        {data.avatarPath && !avatarFailed ? (
          <img
            className="noti-avatar"
            src={data.avatarPath}
            alt=""
            draggable={false}
            onError={() => setAvatarFailed(true)}
          />
        ) : (
          <div className="noti-avatar" style={{ background: meta.bg }}>
            {meta.label}
          </div>
        )}
        <div className="noti-text">
          <div className="noti-title">{data.title || data.appName}</div>
          <div className="noti-body">{data.content}</div>
        </div>
      </div>
      <span className="noti-time">{formatTime(data.timestamp)}</span>
      <button
        className="noti-close"
        aria-label="关闭"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          beginExit()
        }}
      >
        ✕
      </button>
    </div>
  )
}
