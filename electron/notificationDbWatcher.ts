import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { ListenScope, SourceToggles } from './settings'

const POLL_INTERVAL_MS = 1500

export interface DbNotification {
  id: number
  appName: string
  appId: string
  title: string
  content: string
  timestamp: number
  avatarPath?: string
  /** 信号来源：windows=本机通知中心应用，phonelink=Phone Link 镜像 */
  source: 'windows' | 'phonelink'
}

function log(...args: unknown[]): void {
  console.log(`[dbwatch] ${new Date().toISOString()}`, ...args)
}

/** AUMID → 应用显示名（覆盖四个目标 IM，其余取 AUMID 尾段） */
const APP_NAME_MAP: Array<{ test: RegExp; name: string }> = [
  { test: /^Weixin$|WeChat|Weixin/i, name: '微信' },
  { test: /^QQ$/, name: 'QQ' },
  { test: /WXWork|WeChatWork|企业微信/i, name: '企业微信' },
  { test: /DingTalk|钉钉/i, name: '钉钉' },
  { test: /^LM\.GlassNotify/i, name: 'GlassNotify' }
]

function appDisplayName(aumid: string): string {
  for (const m of APP_NAME_MAP) {
    if (m.test.test(aumid)) return m.name
  }
  const tail = aumid.split('!').pop() ?? aumid
  const base = tail.split(/[\\/]/).pop() ?? tail
  return base.replace(/\.exe$/i, '') || aumid
}

/** 目标过滤：scope=im 时仅四大 IM；scope=all 时排除系统通知；测试通知始终放行 */
const IM_AUMID_PATTERNS: RegExp[] = [
  /^Weixin$|WeChat|Weixin/i,
  /^QQ$/,
  /WXWork|WeChatWork|企业微信/i,
  /DingTalk|钉钉/i
]

function isTargetApp(aumid: string, handlerType: string, scope: ListenScope, title: string): boolean {
  if (title.startsWith('GlassNotify')) return true
  if (scope === 'all') return handlerType !== 'app:system'
  return IM_AUMID_PATTERNS.some((p) => p.test(aumid))
}

/** Phone Link 镜像通知的 AUMID 形如
 *  Microsoft.YourPhone_xxx!YourPhoneNotifications_com.tencent.mm */
const PHONE_LINK_RE = /^Microsoft\.YourPhone_.+!YourPhoneNotifications_(.+)$/

const TEXT_RE = /<text(?:\s[^>]*)?>([\s\S]*?)<\/text>/g
const IMAGE_RE = /<image(?:\s[^>]*)?\ssrc="([^"]+)"/

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&')
}

/** 从 toast XML 提取文本元素（已解码、去空） */
function extractTexts(xml: string): string[] {
  const texts: string[] = []
  let m: RegExpExecArray | null
  TEXT_RE.lastIndex = 0
  while ((m = TEXT_RE.exec(xml)) !== null) {
    const t = decodeXmlEntities(m[1]).trim()
    if (t.length > 0) texts.push(t)
  }
  return texts
}

/** 提取 toast XML 里的头像/图标图片，归一化为可加载的 URL */
function extractAvatar(xml: string): string | undefined {
  const m = IMAGE_RE.exec(xml)
  if (!m) return undefined
  let src = decodeXmlEntities(m[1]).trim()
  if (src.length === 0) return undefined
  if (/^file:\/\/\//i.test(src)) return src
  if (/^https?:\/\//i.test(src)) return src
  if (/^[A-Za-z]:[\\/]/.test(src)) {
    return encodeURI('file:///' + src.replace(/\\/g, '/'))
  }
  // ms-appdata 等应用包内 URI 无法直接解析
  return undefined
}

/** FILETIME（1601 起 100ns）→ Unix 毫秒 */
function filetimeToMs(ft: string): number {
  try {
    return Number(BigInt(ft) / 10000n - 11644473600000n)
  } catch {
    return Date.now()
  }
}

interface NotificationRow {
  Id: number
  HandlerId: number
  Type: string
  ArrivalTime: string
  Payload: Uint8Array
}

interface HandlerRow {
  RecordId: number
  PrimaryId: string
  HandlerType: string
}

/**
 * 直读 Windows 通知中心数据库（wpndatabase.db，SQLite/WAL）。
 * 两路信号按 AUMID 分流：
 * - windows：本机应用通知（QQ/钉钉等），texts[0]=标题 texts[1]=正文
 * - phonelink：Phone Link 从手机镜像的通知（微信/企微），
 *   texts[0]=应用名 texts[1]=发送人/群 texts[2]=消息内容
 */
export class NotificationDbWatcher {
  private timer: NodeJS.Timeout | null = null
  private db: DatabaseSync | null = null
  private handlerCache = new Map<number, HandlerRow>()
  private seen = new Set<number>()
  private firstScan = true
  private sources: SourceToggles = { windows: true, phoneLink: true, http: true }
  private scope: ListenScope = 'im'
  private onNotification: (n: DbNotification) => void
  /** 通知通过过滤后回调（用于动态横幅抑制） */
  onPassAumid: ((aumid: string) => void) | null = null

  constructor(onNotification: (n: DbNotification) => void) {
    this.onNotification = onNotification
  }

  setSources(sources: SourceToggles): void {
    this.sources = sources
  }

  setScope(scope: ListenScope): void {
    this.scope = scope
  }

  private dbPath(): string {
    const localAppData = process.env.LOCALAPPDATA
    if (!localAppData) throw new Error('LOCALAPPDATA not set')
    return path.join(localAppData, 'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db')
  }

  private openDb(): DatabaseSync | null {
    if (this.db) return this.db
    try {
      this.db = new DatabaseSync(this.dbPath(), { readOnly: true })
      return this.db
    } catch (err) {
      log('open db failed:', (err as Error).message)
      return null
    }
  }

  private refreshHandlers(): void {
    const db = this.db
    if (!db) return
    try {
      const rows = db
        .prepare('SELECT RecordId, PrimaryId, HandlerType FROM NotificationHandler')
        .all() as unknown as HandlerRow[]
      this.handlerCache.clear()
      for (const r of rows) this.handlerCache.set(r.RecordId, r)
    } catch (err) {
      log('refresh handlers failed:', (err as Error).message)
    }
  }

  /** 当前符合目标过滤的全部 AUMID（横幅抑制预置用）；缓存未就绪时先加载 */
  getTargetAumids(): string[] {
    if (this.handlerCache.size === 0) {
      const db = this.openDb()
      if (db) this.refreshHandlers()
    }
    const result: string[] = []
    for (const h of this.handlerCache.values()) {
      if (PHONE_LINK_RE.test(h.PrimaryId)) {
        result.push(h.PrimaryId)
      } else if (isTargetApp(h.PrimaryId, h.HandlerType, this.scope, '')) {
        result.push(h.PrimaryId)
      }
    }
    return result
  }

  private poll(): void {
    const db = this.openDb()
    if (!db) return
    try {
      const rows = db
        .prepare(
          "SELECT Id, HandlerId, Type, CAST(ArrivalTime AS TEXT) AS ArrivalTime, Payload FROM Notification WHERE Type = 'toast'"
        )
        .all() as unknown as NotificationRow[]

      const unknownHandler = rows.some((r) => !this.handlerCache.has(r.HandlerId))
      if (unknownHandler || this.handlerCache.size === 0) {
        this.refreshHandlers()
      }

      const current = new Set<number>()
      for (const row of rows) {
        current.add(row.Id)
        if (this.seen.has(row.Id)) continue
        this.seen.add(row.Id)
        if (this.firstScan) continue

        const handler = this.handlerCache.get(row.HandlerId)
        const aumid = handler?.PrimaryId ?? ''
        const xml = new TextDecoder('utf-8').decode(row.Payload)
        const texts = extractTexts(xml)
        const phoneLinkMatch = PHONE_LINK_RE.exec(aumid)

        if (phoneLinkMatch) {
          if (!this.sources.phoneLink) continue
          // Phone Link：texts[0]=应用名 texts[1]=发送人/群 texts[2]=内容
          const appName = texts[0] || appDisplayName(aumid)
          const title = texts[1] ?? ''
          const content = texts.slice(2).join(' ')
          this.onNotification({
            id: row.Id,
            appName,
            appId: aumid,
            title,
            content,
            timestamp: filetimeToMs(row.ArrivalTime),
            avatarPath: extractAvatar(xml),
            source: 'phonelink'
          })
          this.onPassAumid?.(aumid)
          continue
        }

        if (!this.sources.windows) continue
        const title = texts[0] ?? ''
        if (!isTargetApp(aumid, handler?.HandlerType ?? '', this.scope, title)) continue
        this.onNotification({
          id: row.Id,
          appName: appDisplayName(aumid),
          appId: aumid,
          title,
          content: texts.slice(1).join(' '),
          timestamp: filetimeToMs(row.ArrivalTime),
          avatarPath: extractAvatar(xml),
          source: 'windows'
        })
        this.onPassAumid?.(aumid)
      }
      // 清理已从通知中心移除的 id
      for (const id of this.seen) {
        if (!current.has(id)) this.seen.delete(id)
      }
      this.firstScan = false
    } catch (err) {
      // 瞬时锁冲突或 WAL 撕裂：丢弃本轮，下轮重试；连续失败则重开连接
      log('poll failed:', (err as Error).message)
      this.db?.close()
      this.db = null
    }
  }

  start(): void {
    if (this.timer) return
    log('watching', this.dbPath())
    this.poll()
    this.timer = setInterval(() => this.poll(), POLL_INTERVAL_MS)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    try {
      this.db?.close()
    } catch {
      // 忽略关闭错误
    }
    this.db = null
  }
}
