import { execFile } from 'node:child_process'
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

const REG_BASE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings'
const MAX_CONCURRENT = 4

function log(...args: unknown[]): void {
  console.log(`[banner] ${new Date().toISOString()}`, ...args)
}

/**
 * 原应用通知横幅抑制：对已接管的 AUMID 写注册表 ShowBanner=0，
 * 通知仍进通知中心（数据库可读），但不再弹系统横幅。
 *
 * 写入走并发受限的队列（reg.exe 进程创建较重，一次性几百个会把
 * 主进程和系统拖死）；AUMID 列表持久化一次，关闭开关时恢复。
 */
export class BannerSuppressor {
  private file: string
  private applied = new Set<string>()
  private queue: Array<{ aumid: string; suppressed: boolean }> = []
  private active = 0

  constructor() {
    this.file = path.join(app.getPath('userData'), 'suppressed-aumids.json')
    try {
      const list = JSON.parse(fs.readFileSync(this.file, 'utf8')) as string[]
      this.applied = new Set(list)
    } catch {
      // 首次运行
    }
  }

  suppress(aumid: string): void {
    if (this.applied.has(aumid)) return
    this.applied.add(aumid)
    this.persist()
    this.enqueue(aumid, true)
  }

  suppressAll(aumids: string[]): void {
    let added = 0
    for (const a of aumids) {
      if (this.applied.has(a)) continue
      this.applied.add(a)
      this.queue.push({ aumid: a, suppressed: true })
      added++
    }
    if (added === 0) return
    this.persist()
    log(`suppressing ${added} aumids (queued)`)
    this.pump()
  }

  /** 关闭抑制：恢复所有已写过的 AUMID */
  restoreAll(): void {
    if (this.applied.size === 0) return
    for (const aumid of this.applied) {
      this.queue.push({ aumid, suppressed: false })
    }
    this.applied.clear()
    this.persist()
    log(`restoring ${this.queue.length} banners (queued)`)
    this.pump()
  }

  private enqueue(aumid: string, suppressed: boolean): void {
    this.queue.push({ aumid, suppressed })
    this.pump()
  }

  private pump(): void {
    while (this.active < MAX_CONCURRENT && this.queue.length > 0) {
      const job = this.queue.shift()!
      this.active++
      this.write(job.aumid, job.suppressed, () => {
        this.active--
        this.pump()
      })
    }
  }

  private write(aumid: string, suppressed: boolean, done: () => void): void {
    const key = `${REG_BASE}\\${aumid}`
    const args = suppressed
      ? ['add', key, '/v', 'ShowBanner', '/t', 'REG_DWORD', '/d', '0', '/f']
      : ['delete', key, '/v', 'ShowBanner', '/f']
    execFile('reg', args, (err) => {
      // delete 时值不存在会报错，属预期
      if (err && suppressed) {
        log('reg write failed for', aumid, (err as Error).message)
      }
      done()
    })
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, JSON.stringify([...this.applied], null, 2), 'utf8')
    } catch {
      // 忽略
    }
  }
}
