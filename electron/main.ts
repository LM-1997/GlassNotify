import { app, BrowserWindow, dialog, ipcMain, Menu, screen, Tray } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { createTrayIcon } from './icon'
import { NotificationWindowController } from './notificationWindow'
import { NotificationDbWatcher } from './notificationDbWatcher'
import { SettingsStore } from './settings'
import { NotifyHttpServer } from './notifyHttpServer'
import { HistoryStore } from './history'
import { BannerSuppressor } from './bannerSuppress'

// C# 辅助进程：发测试通知（--send-test）+ 微信/企微标题监视（--watch-titles）
// 开发态在源码目录，打包后在 resources/listener/
const LISTENER_EXE = app.isPackaged
  ? path.join(process.resourcesPath, 'listener', 'NotificationListener.exe')
  : path.join(app.getAppPath(), 'electron', 'listener', 'NotificationListener.exe')

// 提示音目录（开发态源码目录，打包后 resources/sounds/）
const SOUNDS_DIR = app.isPackaged
  ? path.join(process.resourcesPath, 'sounds')
  : path.join(app.getAppPath(), 'resources', 'sounds')

// 自定义音效目录（userData/sounds，导入的文件按 key 命名）
const CUSTOM_SOUNDS_DIR = path.join(app.getPath('userData'), 'sounds')

const SOUND_KEYS = ['default', 'wechat', 'qq', 'wework', 'dingtalk']
const AUDIO_EXTS = ['.mp3', '.wav', '.ogg', '.m4a', '.flac']

const MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac'
}

/** 在目录里找指定 key 的音频文件（任意受支持扩展名） */
function findSoundFile(dir: string, key: string): string | null {
  for (const ext of AUDIO_EXTS) {
    const p = path.join(dir, `${key}${ext}`)
    if (fs.existsSync(p)) return p
  }
  return null
}

/**
 * 按当前主题加载提示音为 data URL（渲染层 <audio> 直接播放，规避 file:// 跨域）。
 * 优先级：自定义（userData/sounds）> 主题目录 > 合成风铃兜底。
 */
function loadSoundMap(theme: string): Record<string, string> {
  const map: Record<string, string> = {}
  const themeDir = path.join(SOUNDS_DIR, theme === 'custom' ? 'glass' : theme)
  for (const key of SOUND_KEYS) {
    const file =
      findSoundFile(CUSTOM_SOUNDS_DIR, key) ?? findSoundFile(themeDir, key) ?? findSoundFile(path.join(SOUNDS_DIR, 'glass'), key)
    if (!file) continue
    try {
      const buf = fs.readFileSync(file)
      const mime = MIME_BY_EXT[path.extname(file).toLowerCase()] ?? 'audio/mpeg'
      map[key] = `data:${mime};base64,${buf.toString('base64')}`
    } catch {
      // 单个音缺失不阻断
    }
  }
  return map
}

function log(...args: unknown[]): void {
  console.log(`[main] ${new Date().toISOString()}`, ...args)
}

const settings = new SettingsStore()
const controller = new NotificationWindowController()
const history = new HistoryStore()
const banner = new BannerSuppressor()
let lastSoundTheme = settings.get().soundTheme
let soundMap = loadSoundMap(lastSoundTheme)

/** Phone Link 内容通知到达后 15 秒内，抑制同应用的标题未读数通知（避免双弹） */
const lastContentNotifyByApp = new Map<string, number>()
const DEDUP_WINDOW_MS = 15000

function deliver(
  n: { id: number; appName: string; appId: string; title: string; content: string; timestamp: number; avatarPath?: string },
  source: string
): void {
  history.add({
    time: n.timestamp || Date.now(),
    appName: n.appName,
    title: n.title,
    content: n.content,
    source
  })
  if (source === 'phonelink' || source === 'http') {
    lastContentNotifyByApp.set(n.appName, Date.now())
  }
  controller
    .deliver({
      id: n.id,
      appName: n.appName,
      appId: n.appId,
      title: n.title,
      content: n.content,
      timestamp: n.timestamp || Date.now(),
      avatarPath: n.avatarPath
    })
    .catch((err) => log('deliver failed:', err))
}

const watcher = new NotificationDbWatcher((n) => {
  deliver(n, n.source)
})
watcher.onPassAumid = (aumid) => {
  if (settings.get().suppressBanners) banner.suppress(aumid)
}

const httpServer = new NotifyHttpServer(
  (n) => {
    deliver(
      {
        id: Date.now(),
        appName: n.app,
        appId: 'http-endpoint',
        title: n.title,
        content: n.body,
        timestamp: Date.now()
      },
      'http'
    )
  },
  () => settings.get().httpToken
)

let tray: Tray | null = null
let settingsWin: BrowserWindow | null = null
let titleWatcherChild: ChildProcess | null = null
let quitting = false

function sendTestToast(): void {
  const child = spawn(LISTENER_EXE, ['--send-test'], { stdio: 'ignore' })
  child.on('error', (err) => log('send-test failed:', err.message))
  child.on('exit', (code) => log(`send-test exited with ${code}`))
}

/**
 * 微信/企业微信不发系统通知，无法走通知中心数据库。
 * 监视其主窗口标题的未读数（"微信(3)"），数字增长时弹通知。
 * Phone Link 已给出同应用的内容通知时跳过（去重窗口）。
 */
function startTitleWatcher(): void {
  if (quitting) return
  log('starting title watcher:', LISTENER_EXE)
  const child = spawn(LISTENER_EXE, ['--watch-titles'], { stdio: ['ignore', 'pipe', 'pipe'] })
  titleWatcherChild = child
  child.stdout.setEncoding('utf8')
  const rl = readline.createInterface({ input: child.stdout })
  rl.on('line', (line) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let msg: { app?: string; unread?: number; time?: string; error?: string }
    try {
      msg = JSON.parse(trimmed)
    } catch {
      return
    }
    if (msg.error) {
      log('title watcher error:', msg.error)
      return
    }
    if (!msg.app || typeof msg.unread !== 'number') return
    const last = lastContentNotifyByApp.get(msg.app) ?? 0
    if (Date.now() - last < DEDUP_WINDOW_MS) {
      log(`title event for ${msg.app} deduped (content notify ${Date.now() - last}ms ago)`)
      return
    }
    deliver(
      {
        id: Date.now(),
        appName: msg.app,
        appId: `title-watch:${msg.app}`,
        title: msg.app,
        content: msg.unread > 1 ? `收到 ${msg.unread} 条新消息` : '收到 1 条新消息',
        timestamp: Date.parse(msg.time ?? '') || Date.now()
      },
      'title'
    )
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (d: string) => log('title watcher stderr:', d.trim()))
  child.on('exit', (code) => {
    log(`title watcher exited with ${code}`)
    if (!quitting) setTimeout(startTitleWatcher, 3000)
  })
}

function openSettingsWindow(): void {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show()
    settingsWin.focus()
    return
  }
  const win = new BrowserWindow({
    width: 440,
    height: 720,
    title: '琉璃通知 · 设置',
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    backgroundColor: '#15171c',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  settingsWin = win
  win.webContents.on('console-message', (event) => {
    const msg = (event as unknown as { message?: string }).message ?? ''
    if (/error/i.test(msg)) {
      log('settings renderer:', msg)
    }
  })
  win.once('ready-to-show', () => win.show())
  win.on('closed', () => {
    settingsWin = null
  })
  win.loadFile(path.join(__dirname, '..', '..', 'dist', 'settings.html'))
}

function createTray(): void {
  tray = new Tray(createTrayIcon())
  tray.setToolTip('琉璃通知 GlassNotify — 液态玻璃通知中心')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '设置', click: () => openSettingsWindow() },
      { label: '发送测试通知', click: () => sendTestToast() },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          app.quit()
        }
      }
    ])
  )
  tray.on('double-click', () => openSettingsWindow())
}

function registerIpc(): void {
  ipcMain.on('notification:ready', () => controller.handleRendererReady())
  ipcMain.on('notification:received', (_e, deliveryId: number) =>
    controller.handleReceived(deliveryId)
  )
  ipcMain.on('notification:layout', (_e, layout) => controller.handleLayout(layout))
  ipcMain.on('notification:dragStart', (_e, index: number) => controller.handleDragStart(index))
  ipcMain.on('notification:dragEnd', (_e, index: number, dismissed: boolean) =>
    controller.handleDragEnd(index, dismissed)
  )
  ipcMain.on('notification:cardHide', (_e, index: number) => controller.handleCardHide(index))
  ipcMain.on('notification:close', () => controller.handleClose())
  ipcMain.on('settings:send-test', () => sendTestToast())
  ipcMain.handle('settings:get', () => settings.get())
  ipcMain.handle('settings:set', (_e, patch) => settings.set(patch))
  ipcMain.handle('history:list', (_e, limit?: number) => history.list(limit ?? 50))
  ipcMain.handle('history:clear', () => {
    history.clear()
  })
  ipcMain.handle('net:info', () => ({
    lanIp: NotifyHttpServer.lanIp(),
    port: httpServer.getPort(),
    token: settings.get().httpToken
  }))
  ipcMain.handle('sounds:map', () => soundMap)

  // 自定义音效：选文件 → 拷到 userData/sounds/<key>.<ext> → 重载音效表
  ipcMain.handle('sounds:import', async (_e, key: string) => {
    if (!SOUND_KEYS.includes(key)) return { ok: false, error: 'bad key' }
    const win = BrowserWindow.getFocusedWindow() ?? settingsWin
    const opts: Electron.OpenDialogOptions = {
      title: `选择「${key}」的提示音文件`,
      properties: ['openFile'],
      filters: [{ name: '音频', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'flac'] }]
    }
    const result = win
      ? await dialog.showOpenDialog(win, opts)
      : await dialog.showOpenDialog(opts)
    if (result.canceled || result.filePaths.length === 0) return { ok: false, error: 'canceled' }
    const src = result.filePaths[0]
    const ext = path.extname(src).toLowerCase()
    if (!AUDIO_EXTS.includes(ext)) return { ok: false, error: 'unsupported format' }
    try {
      fs.mkdirSync(CUSTOM_SOUNDS_DIR, { recursive: true })
      // 清掉该 key 的旧文件再写入新扩展名
      for (const e of AUDIO_EXTS) {
        const old = path.join(CUSTOM_SOUNDS_DIR, `${key}${e}`)
        if (fs.existsSync(old)) fs.rmSync(old)
      }
      fs.copyFileSync(src, path.join(CUSTOM_SOUNDS_DIR, `${key}${ext}`))
      soundMap = loadSoundMap(settings.get().soundTheme)
      log(`custom sound imported: ${key}${ext}`)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  ipcMain.handle('sounds:remove-custom', (_e, key: string) => {
    for (const e of AUDIO_EXTS) {
      const p = path.join(CUSTOM_SOUNDS_DIR, `${key}${e}`)
      if (fs.existsSync(p)) fs.rmSync(p, { force: true })
    }
    soundMap = loadSoundMap(settings.get().soundTheme)
    return { ok: true }
  })

  // 查询某 key 当前是否有自定义音效（UI 展示用）
  ipcMain.handle('sounds:custom-list', () => {
    const result: Record<string, boolean> = {}
    for (const key of SOUND_KEYS) {
      result[key] = findSoundFile(CUSTOM_SOUNDS_DIR, key) !== null
    }
    return result
  })
}

function applySettings(): void {
  const s = settings.get()
  controller.setPosition(s.position)
  watcher.setScope(s.scope)
  watcher.setSources(s.sources)
  if (s.sources.http) {
    if (httpServer.getPort() !== s.httpPort) httpServer.start(s.httpPort)
  } else {
    httpServer.stop()
  }
  if (s.suppressBanners) {
    // 预置已知目标 AUMID（QQ/钉钉/Phone Link 镜像等）
    banner.suppressAll(watcher.getTargetAumids())
  } else {
    banner.restoreAll()
  }
  if (s.soundTheme !== lastSoundTheme) {
    lastSoundTheme = s.soundTheme
    soundMap = loadSoundMap(s.soundTheme)
    log(`sound theme switched to ${s.soundTheme}`)
  }
  // 开机自启：注册表 Run（打包版才有稳定路径；开发模式不写）
  if (app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: s.autoStart })
  }
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    log('second instance blocked')
  })

  app.whenReady().then(() => {
    log('app ready, electron', process.versions.electron)
    applySettings()
    settings.onChange(() => applySettings())
    registerIpc()
    createTray()
    controller.schedulePreheat()
    watcher.start()
    startTitleWatcher()

    screen.on('display-metrics-changed', () => controller.handleDisplayMetricsChanged())

    // 调试/自检入口：--send-test 在启动 4 秒后投一条静默系统通知走完整链路
    // （watcher 首扫在启动时完成，之后 1.5s 内即可捕获新 toast）
    if (process.argv.includes('--send-test')) {
      setTimeout(sendTestToast, 4000)
    }
    if (process.argv.includes('--open-settings')) {
      openSettingsWindow()
    }
    const autoQuit = process.argv.find((a) => a.startsWith('--auto-quit'))
    if (autoQuit) {
      const ms = Number(autoQuit.split('=')[1]) || 15000
      setTimeout(() => app.quit(), ms)
    }
  })

  app.on('before-quit', () => {
    quitting = true
    watcher.stop()
    httpServer.stop()
    controller.destroy()
    if (titleWatcherChild && !titleWatcherChild.killed) titleWatcherChild.kill()
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.destroy()
  })

  app.on('window-all-closed', () => {
    // 托盘常驻，不随窗口退出
  })
}
