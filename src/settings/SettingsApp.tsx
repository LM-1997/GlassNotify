import { useEffect, useState } from 'react'

interface AppSettings {
  position: 'top-right' | 'bottom-right'
  scope: 'im' | 'all'
  sources: { windows: boolean; phoneLink: boolean; http: boolean }
  httpPort: number
  httpToken: string
  suppressBanners: boolean
  soundEnabled: boolean
  soundVolume: number
  soundTheme: 'freedesktop' | 'glass' | 'mixkit' | 'custom'
  autoStart: boolean
}

interface HistoryEntry {
  id: number
  time: number
  appName: string
  title: string
  content: string
  source: string
}

interface NetInfo {
  lanIp: string
  port: number
  token: string
}

declare global {
  interface Window {
    settingsApi: {
      get(): Promise<AppSettings>
      set(patch: Partial<AppSettings>): Promise<AppSettings>
      sendTest(): void
      historyList(limit?: number): Promise<HistoryEntry[]>
      historyClear(): Promise<void>
      netInfo(): Promise<NetInfo>
      soundsMap(): Promise<Record<string, string>>
      importSound(key: string): Promise<{ ok: boolean; error?: string }>
      removeCustomSound(key: string): Promise<{ ok: boolean }>
      customSoundList(): Promise<Record<string, boolean>>
    }
  }
}

const SOURCE_LABELS: Record<string, { name: string; desc: string }> = {
  windows: { name: 'Windows 通知中心', desc: 'QQ、钉钉等本机应用通知（含发送人和内容）' },
  phoneLink: { name: 'Phone Link 镜像', desc: '手机微信/企业微信通知经"链接至 Windows"转发' },
  http: { name: 'HTTP 接收端点', desc: '手机转发 App / 脚本 POST 推送' }
}

const SOURCE_TAG: Record<string, string> = {
  windows: '通知中心',
  phonelink: 'Phone Link',
  http: 'HTTP',
  title: '标题'
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button className={`toggle${on ? ' on' : ''}`} onClick={() => onChange(!on)} role="switch">
      <span className="toggle-knob" />
    </button>
  )
}

function Segmented<T extends string>({
  value,
  options,
  onChange
}: {
  value: T
  options: Array<{ value: T; label: string; hint?: string }>
  onChange: (v: T) => void
}) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button
          key={o.value}
          className={`seg-item${value === o.value ? ' active' : ''}`}
          onClick={() => onChange(o.value)}
        >
          <span className="seg-label">{o.label}</span>
          {o.hint && <span className="seg-hint">{o.hint}</span>}
        </button>
      ))}
    </div>
  )
}

function formatTime(ts: number): string {
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

export default function SettingsApp() {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [net, setNet] = useState<NetInfo | null>(null)
  const [testSent, setTestSent] = useState(false)
  const [portDraft, setPortDraft] = useState('')
  const [customSounds, setCustomSounds] = useState<Record<string, boolean>>({})

  useEffect(() => {
    window.settingsApi.get().then((s) => {
      setSettings(s)
      setPortDraft(String(s.httpPort))
    })
    window.settingsApi.historyList().then(setHistory)
    window.settingsApi.netInfo().then(setNet)
    window.settingsApi.customSoundList().then(setCustomSounds)
  }, [])

  async function update(patch: Partial<AppSettings>) {
    const next = await window.settingsApi.set(patch)
    setSettings(next)
    window.settingsApi.netInfo().then(setNet)
  }

  function sendTest() {
    window.settingsApi.sendTest()
    setTestSent(true)
    setTimeout(() => setTestSent(false), 2500)
    setTimeout(() => window.settingsApi.historyList().then(setHistory), 3000)
  }

  /** 试听提示音（设置窗口内直接播） */
  async function previewSound(key: string) {
    try {
      const map = await window.settingsApi.soundsMap()
      const url = map[key] ?? map['default']
      if (!url) return
      const audio = new Audio(url)
      audio.volume = settings?.soundVolume ?? 0.6
      audio.play().catch(() => {})
    } catch {
      // 忽略
    }
  }

  /** 导入自定义音效：选文件 → 主进程拷入 userData/sounds → 刷新状态 */
  async function importSound(key: string) {
    const r = await window.settingsApi.importSound(key)
    if (r.ok) {
      setCustomSounds(await window.settingsApi.customSoundList())
    }
  }

  async function clearAllCustom() {
    for (const key of ['default', 'wechat', 'qq', 'wework', 'dingtalk']) {
      if (customSounds[key]) await window.settingsApi.removeCustomSound(key)
    }
    setCustomSounds(await window.settingsApi.customSoundList())
  }

  const hasAnyCustom = Object.values(customSounds).some(Boolean)

  async function clearHistory() {
    await window.settingsApi.historyClear()
    setHistory([])
  }

  function applyPort() {
    const p = Number(portDraft)
    if (Number.isInteger(p) && p > 0 && p < 65536 && p !== settings?.httpPort) {
      update({ httpPort: p })
    } else {
      setPortDraft(String(settings?.httpPort ?? ''))
    }
  }

  if (!settings) {
    return <div className="loading">加载中…</div>
  }

  const notifyUrl = `http://${net?.lanIp ?? 'IP'}:${settings.httpPort}/notify?token=${settings.httpToken}`

  return (
    <div className="settings">
      <div className="titlebar">
        <span className="titlebar-label">琉璃通知 · 设置</span>
        <button className="titlebar-close" aria-label="关闭" onClick={() => window.close()}>
          ✕
        </button>
      </div>
      <div className="settings-body">
        <div className="brand">
          <div className="brand-icon" />
          <div className="brand-text">
            <span className="brand-name">琉璃通知</span>
            <span className="brand-sub">GlassNotify</span>
          </div>
        </div>

        <section className="group">
          <h2 className="group-title">通用</h2>
        <div className="source-row">
          <div className="source-info">
            <span className="source-name">开机自启动</span>
            <span className="source-desc">开机后自动在托盘运行（安装版生效）</span>
          </div>
          <Toggle on={settings.autoStart} onChange={(v) => update({ autoStart: v })} />
        </div>
      </section>

      <section className="group">
        <h2 className="group-title">通知位置</h2>
        <Segmented
          value={settings.position}
          onChange={(v) => update({ position: v })}
          options={[
            { value: 'top-right', label: '右上角', hint: '与 WeFlow 一致' },
            { value: 'bottom-right', label: '右下角' }
          ]}
        />
      </section>

      <section className="group">
        <h2 className="group-title">信号源</h2>
        {(Object.keys(SOURCE_LABELS) as Array<keyof AppSettings['sources']>).map((key) => (
          <div className="source-row" key={key}>
            <div className="source-info">
              <span className="source-name">{SOURCE_LABELS[key].name}</span>
              <span className="source-desc">{SOURCE_LABELS[key].desc}</span>
            </div>
            <Toggle
              on={settings.sources[key]}
              onChange={(v) => update({ sources: { ...settings.sources, [key]: v } })}
            />
          </div>
        ))}
      </section>

      <section className="group">
        <h2 className="group-title">监听范围（仅"Windows 通知中心"源）</h2>
        <Segmented
          value={settings.scope}
          onChange={(v) => update({ scope: v })}
          options={[
            { value: 'im', label: '仅四大 IM', hint: '微信 · QQ · 企业微信 · 钉钉' },
            { value: 'all', label: '全部应用', hint: '排除系统通知' }
          ]}
        />
      </section>

      <section className="group">
        <h2 className="group-title">提示音</h2>
        <div className="source-row">
          <div className="source-info">
            <span className="source-name">播放提示音</span>
            <span className="source-desc">每个 IM 有专属音色</span>
          </div>
          <Toggle on={settings.soundEnabled} onChange={(v) => update({ soundEnabled: v })} />
        </div>
        {settings.soundEnabled && (
          <>
            <Segmented
              value={settings.soundTheme === 'custom' ? 'freedesktop' : settings.soundTheme}
              onChange={(v) => update({ soundTheme: v })}
              options={[
                { value: 'freedesktop', label: 'Linux 桌面', hint: '经典系统音' },
                { value: 'glass', label: '风铃', hint: '程序合成' },
                { value: 'mixkit', label: 'Mixkit', hint: '免费商用音效' }
              ]}
            />
            <div className="field-row">
              <label className="field-label">音量</label>
              <input
                className="volume-slider"
                type="range"
                min={0}
                max={100}
                value={Math.round(settings.soundVolume * 100)}
                onChange={(e) => update({ soundVolume: Number(e.target.value) / 100 })}
              />
              <span className="volume-value">{Math.round(settings.soundVolume * 100)}%</span>
            </div>
            <div className="sound-preview-row">
              {(
                [
                  ['default', '默认'],
                  ['wechat', '微信'],
                  ['qq', 'QQ'],
                  ['wework', '企微'],
                  ['dingtalk', '钉钉']
                ] as Array<[string, string]>
              ).map(([key, label]) => (
                <button key={key} className="sound-chip" onClick={() => previewSound(key)}>
                  ▶ {label}
                </button>
              ))}
            </div>
            <p className="note dim">自定义音效（优先于主题）：</p>
            <div className="sound-preview-row">
              {(
                [
                  ['default', '默认'],
                  ['wechat', '微信'],
                  ['qq', 'QQ'],
                  ['wework', '企微'],
                  ['dingtalk', '钉钉']
                ] as Array<[string, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  className={`sound-chip${customSounds[key] ? ' has-custom' : ''}`}
                  onClick={() => importSound(key)}
                >
                  ⬆ {label}
                  {customSounds[key] ? ' ·' : ''}
                </button>
              ))}
            </div>
            {hasAnyCustom && (
              <button className="ghost-btn" onClick={clearAllCustom}>
                清除全部自定义音效
              </button>
            )}
            <p className="note dim">
              点「⬆」选择本地音频文件（mp3/wav 等）作为该应用的提示音——
              想用 iOS 三全音或微信原声，提取后导入即可。
            </p>
          </>
        )}
      </section>

      {settings.sources.http && (
        <section className="group">
          <h2 className="group-title">HTTP 端点</h2>
          <div className="field-row">
            <label className="field-label">端口</label>
            <input
              className="field-input"
              value={portDraft}
              onChange={(e) => setPortDraft(e.target.value.replace(/\D/g, ''))}
              onBlur={applyPort}
              onKeyDown={(e) => e.key === 'Enter' && applyPort()}
            />
          </div>
          <div className="field-row">
            <label className="field-label">令牌</label>
            <code className="field-code">{settings.httpToken}</code>
          </div>
          <p className="note">手机转发应用请求此地址（POST，JSON：app / title / body）：</p>
          <code className="url-code" onClick={() => navigator.clipboard?.writeText(notifyUrl)}>
            {notifyUrl}
          </code>
          <p className="note dim">点击复制。令牌也可放 body 的 token 字段或 X-Glass-Token 头。</p>
        </section>
      )}

      <section className="group">
        <h2 className="group-title">接管行为</h2>
        <div className="source-row">
          <div className="source-info">
            <span className="source-name">抑制原应用横幅</span>
            <span className="source-desc">
              对已接管的 AUMID 关闭系统横幅（通知仍进通知中心供读取）
            </span>
          </div>
          <Toggle on={settings.suppressBanners} onChange={(v) => update({ suppressBanners: v })} />
        </div>
        <p className="note dim">
          开启后对 QQ/钉钉/Phone Link 镜像等已接管来源写注册表 ShowBanner=0；关闭时自动恢复。
          微信/企微本就不发系统通知，不受影响。
        </p>
      </section>

      <section className="group">
        <h2 className="group-title">通知历史</h2>
        {history.length === 0 ? (
          <p className="note dim">暂无记录（只记录启动后弹过的通知）</p>
        ) : (
          <>
            <div className="history-list">
              {history.slice(0, 30).map((h) => (
                <div className="history-item" key={h.id}>
                  <div className="history-head">
                    <span className="history-app">{h.appName}</span>
                    <span className="history-tag">{SOURCE_TAG[h.source] ?? h.source}</span>
                    <span className="history-time">{formatTime(h.time)}</span>
                  </div>
                  <div className="history-title">{h.title}</div>
                  {h.content && <div className="history-content">{h.content}</div>}
                </div>
              ))}
            </div>
            <button className="ghost-btn" onClick={clearHistory}>
              清空历史
            </button>
          </>
        )}
      </section>

      <section className="group">
        <h2 className="group-title">自检</h2>
        <button className="test-btn" onClick={sendTest}>
          {testSent ? '已发送，注意右上角弹窗' : '发送测试通知'}
        </button>
        <p className="note">
          测试通知会静默进入系统通知中心（不弹系统横幅），GlassNotify 应在 1.5 秒内以液态玻璃样式弹出。
        </p>
      </section>

      <section className="group">
        <h2 className="group-title">工作原理</h2>
        <p className="note">
          三路信号：<b>通知中心数据库</b>（QQ/钉钉，1.5 秒轮询）、<b>Phone Link 镜像</b>（手机微信/企微，
          同样从通知中心读取）、<b>HTTP 端点</b>（手机转发 App 直推）。另有微信/企微<b>窗口标题未读数</b>
          兜底（Phone Link 15 秒内已有内容通知时自动去重）。全部无需额外权限。
        </p>
      </section>
      </div>
    </div>
  )
}
