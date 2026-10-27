import { app } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export type NotiPosition = 'top-right' | 'bottom-right'
export type ListenScope = 'im' | 'all'

export interface SourceToggles {
  /** Windows 通知中心（QQ/钉钉等本机应用通知） */
  windows: boolean
  /** Phone Link 镜像（手机微信/企微通知转发到通知中心） */
  phoneLink: boolean
  /** 局域网 HTTP 接收端点 */
  http: boolean
}

export interface AppSettings {
  position: NotiPosition
  /** Windows 通知源的应用过滤范围（im=仅四大IM，all=全部应用） */
  scope: ListenScope
  sources: SourceToggles
  httpPort: number
  httpToken: string
  /** 抑制已接管应用的系统横幅（写注册表 ShowBanner=0） */
  suppressBanners: boolean
  /** 通知提示音开关 */
  soundEnabled: boolean
  /** 提示音音量 0-1 */
  soundVolume: number
  /** 提示音主题：freedesktop=Linux 桌面标准音 glass=合成风铃 mixkit=Mixkit 精选 custom=自定义导入 */
  soundTheme: 'freedesktop' | 'glass' | 'mixkit' | 'custom'
  /** 开机自启动（注册表 Run，仅打包版生效） */
  autoStart: boolean
}

const DEFAULTS: AppSettings = {
  position: 'top-right',
  scope: 'im',
  sources: { windows: true, phoneLink: true, http: true },
  httpPort: 37700,
  httpToken: crypto.randomBytes(4).toString('hex'),
  suppressBanners: false,
  soundEnabled: true,
  soundVolume: 0.6,
  soundTheme: 'freedesktop',
  autoStart: false
}

/** 持久化设置（userData/settings.json），变更时通知订阅方 */
export class SettingsStore {
  private file: string
  private data: AppSettings
  private listeners: Array<(s: AppSettings) => void> = []

  constructor() {
    this.file = path.join(app.getPath('userData'), 'settings.json')
    this.data = { ...DEFAULTS, sources: { ...DEFAULTS.sources } }
    let loaded = false
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<AppSettings>
      loaded = true
      if (parsed.position === 'top-right' || parsed.position === 'bottom-right') {
        this.data.position = parsed.position
      }
      if (parsed.scope === 'im' || parsed.scope === 'all') {
        this.data.scope = parsed.scope
      }
      if (parsed.sources) {
        if (typeof parsed.sources.windows === 'boolean') this.data.sources.windows = parsed.sources.windows
        if (typeof parsed.sources.phoneLink === 'boolean') this.data.sources.phoneLink = parsed.sources.phoneLink
        if (typeof parsed.sources.http === 'boolean') this.data.sources.http = parsed.sources.http
      }
      if (typeof parsed.httpPort === 'number' && parsed.httpPort > 0 && parsed.httpPort < 65536) {
        this.data.httpPort = Math.floor(parsed.httpPort)
      }
      if (typeof parsed.httpToken === 'string' && parsed.httpToken.length > 0) {
        this.data.httpToken = parsed.httpToken
      }
      if (typeof parsed.autoStart === 'boolean') {
        this.data.autoStart = parsed.autoStart
      }
      if (typeof parsed.suppressBanners === 'boolean') {
        this.data.suppressBanners = parsed.suppressBanners
      }
      if (typeof parsed.soundEnabled === 'boolean') {
        this.data.soundEnabled = parsed.soundEnabled
      }
      if (typeof parsed.soundVolume === 'number' && parsed.soundVolume >= 0 && parsed.soundVolume <= 1) {
        this.data.soundVolume = parsed.soundVolume
      }
      if (parsed.soundTheme === 'glass' || parsed.soundTheme === 'mixkit' || parsed.soundTheme === 'custom' || parsed.soundTheme === 'freedesktop') {
        // soundTheme 校验见上
        this.data.soundTheme = parsed.soundTheme
      }
    } catch {
      // 首次运行或文件损坏：用默认值
    }
    if (!loaded) {
      // 首次运行：立即落盘（HTTP 令牌等默认值需要被外部读取）
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true })
        fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8')
      } catch {
        // 忽略
      }
    }
  }

  get(): AppSettings {
    return { ...this.data, sources: { ...this.data.sources } }
  }

  set(patch: Partial<AppSettings> & { sources?: SourceToggles }): AppSettings {
    if (patch.position === 'top-right' || patch.position === 'bottom-right') {
      this.data.position = patch.position
    }
    if (patch.scope === 'im' || patch.scope === 'all') {
      this.data.scope = patch.scope
    }
    if (patch.sources) {
      if (typeof patch.sources.windows === 'boolean') this.data.sources.windows = patch.sources.windows
      if (typeof patch.sources.phoneLink === 'boolean') this.data.sources.phoneLink = patch.sources.phoneLink
      if (typeof patch.sources.http === 'boolean') this.data.sources.http = patch.sources.http
    }
    if (typeof patch.httpPort === 'number' && patch.httpPort > 0 && patch.httpPort < 65536) {
      this.data.httpPort = Math.floor(patch.httpPort)
    }
    if (typeof patch.httpToken === 'string' && patch.httpToken.length > 0) {
      this.data.httpToken = patch.httpToken
    }
    if (patch.autoStart === true || patch.autoStart === false) {
      this.data.autoStart = patch.autoStart
    }
    if (typeof patch.suppressBanners === 'boolean') {
      this.data.suppressBanners = patch.suppressBanners
    }
    if (patch.soundEnabled === true || patch.soundEnabled === false) {
      this.data.soundEnabled = patch.soundEnabled
    }
    if (typeof patch.soundVolume === 'number' && patch.soundVolume >= 0 && patch.soundVolume <= 1) {
      this.data.soundVolume = patch.soundVolume
    }
    if (patch.soundTheme === 'glass' || patch.soundTheme === 'mixkit' || patch.soundTheme === 'custom' || patch.soundTheme === 'freedesktop') {
      this.data.soundTheme = patch.soundTheme
    }
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8')
    } catch {
      // 写入失败不影响本次会话生效
    }
    for (const l of this.listeners) l(this.get())
    return this.get()
  }

  onChange(listener: (s: AppSettings) => void): void {
    this.listeners.push(listener)
  }
}
