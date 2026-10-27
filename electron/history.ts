import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

export interface HistoryEntry {
  id: number
  time: number
  appName: string
  title: string
  content: string
  source: string
}

const MAX_ENTRIES = 500
const FLUSH_INTERVAL_MS = 1000

/** 通知历史：内存 + userData/history.jsonl 持久化（批量异步写，避免洪峰阻塞主进程） */
export class HistoryStore {
  private file: string
  private entries: HistoryEntry[] = []
  private seq = 0
  private pending: HistoryEntry[] = []
  private flushTimer: NodeJS.Timeout | null = null

  constructor() {
    this.file = path.join(app.getPath('userData'), 'history.jsonl')
    try {
      const raw = fs.readFileSync(this.file, 'utf8')
      for (const line of raw.split('\n')) {
        const t = line.trim()
        if (!t) continue
        try {
          const e = JSON.parse(t) as HistoryEntry
          this.entries.push(e)
          if (e.id > this.seq) this.seq = e.id
        } catch {
          // 跳过损坏行
        }
      }
      this.entries.reverse() // 文件里旧→新，内存里新→旧
      if (this.entries.length > MAX_ENTRIES) this.entries = this.entries.slice(0, MAX_ENTRIES)
    } catch {
      // 首次运行无文件
    }
  }

  add(entry: Omit<HistoryEntry, 'id'>): void {
    const full: HistoryEntry = { ...entry, id: ++this.seq }
    this.entries.unshift(full)
    if (this.entries.length > MAX_ENTRIES) this.entries.length = MAX_ENTRIES
    this.pending.push(full)
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flush(), FLUSH_INTERVAL_MS)
    }
  }

  list(limit = 50): HistoryEntry[] {
    return this.entries.slice(0, limit)
  }

  clear(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    this.pending = []
    this.entries = []
    try {
      fs.rmSync(this.file, { force: true })
    } catch {
      // 忽略
    }
  }

  private flush(): void {
    this.flushTimer = null
    const batch = this.pending.splice(0)
    if (batch.length === 0) return
    const text = batch.map((e) => JSON.stringify(e)).join('\n') + '\n'
    fs.appendFile(this.file, text, 'utf8', () => {
      // 写失败不影响会话内历史
    })
  }
}
