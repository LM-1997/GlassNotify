import { BrowserWindow, screen } from 'electron'
import path from 'node:path'
import {
  createPanel,
  isSupported,
  setWindowCapturePolicy,
  shutdown,
  type GlassPanel,
  type LumaBand
} from '@hicccc77/electron-liquid-glass'
import type { NotificationData, StackLayout } from '../shared/types'
import type { NotiPosition } from './settings'

// 与 WeFlow 一致的通知窗口几何：344 宽基础窗口，卡片 320x90 内缩 12px
export const NOTI_WIDTH = 344
export const NOTI_HEIGHT = 114
const PADDING = 20
const CARD_INSET = 12
const CARD_WIDTH = NOTI_WIDTH - CARD_INSET * 2
const CARD_HEIGHT = NOTI_HEIGHT - CARD_INSET * 2
const PREHEAT_DELAY_MS = 3000
/** 堆叠卡片上限（窗口最大高度随之约束） */
const MAX_CARDS = 5
/** 拖拽划掉时窗口临时加宽，给卡片右滑让出空间（超出屏幕边缘） */
const DRAG_WIDTH = 720
const LUMA_FORWARD_INTERVAL_MS = 100

function log(...args: unknown[]): void {
  console.log(`[noti] ${new Date().toISOString()}`, ...args)
}

/**
 * 通知窗口控制器（堆叠版）：
 * - 透明无框、不抢焦点的置顶小窗，锚定主显示器工作区角落（默认右上，与 WeFlow 一致）
 * - 多张卡片纵向堆叠，窗口高度随卡片数动态变化（右上角向下生长，右下角向上生长）
 * - 每张卡片一个原生玻璃面板（预建面板池，避免通知路径上的创建开销）
 * - 渲染层上报堆叠布局，主进程对齐各面板；拖拽划掉时窗口临时加宽
 */
export class NotificationWindowController {
  private win: BrowserWindow | null = null
  private panels: GlassPanel[] = []
  private panelVisible: boolean[] = []
  private lumaLastForward: number[] = []
  private nativeGlassUsable = false
  private poolTimer: NodeJS.Timeout | null = null
  private preheatTimer: NodeJS.Timeout | null = null
  private deliverySeq = 0
  private pending: NotificationData[] = []
  private rendererReady = false
  private windowVisible = false
  private currentHeight = NOTI_HEIGHT
  private position: NotiPosition = 'top-right'

  /** 设置变更：立即重定位窗口与全部面板 */
  setPosition(pos: NotiPosition): void {
    this.position = pos
    this.positionWindow()
    this.syncPanelsToWindow()
  }

  /** 启动 3 秒后预热：提前创建窗口与玻璃面板池 */
  schedulePreheat(): void {
    this.preheatTimer = setTimeout(() => {
      this.ensureWindow()
        .then(() => this.startPanelPool())
        .catch((err) => log('preheat failed:', err))
    }, PREHEAT_DELAY_MS)
  }

  async ensureWindow(): Promise<BrowserWindow> {
    if (this.win && !this.win.isDestroyed()) return this.win
    const win = new BrowserWindow({
      width: NOTI_WIDTH,
      height: NOTI_HEIGHT,
      minWidth: NOTI_WIDTH,
      maxWidth: DRAG_WIDTH,
      minHeight: NOTI_HEIGHT,
      maxHeight: 700,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      show: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      type: 'toolbar',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    win.setIgnoreMouseEvents(true, { forward: true })
    this.win = win
    this.currentHeight = NOTI_HEIGHT
    this.positionWindow()
    await win.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'))
    // 防止 file:// 域残留的缩放
    win.webContents.setZoomFactor(1)
    return win
  }

  /** 主显示器工作区角落，padding 20px；右下角时随堆叠高度上移 */
  private positionWindow(): void {
    if (!this.win || this.win.isDestroyed()) return
    const wa = screen.getPrimaryDisplay().workArea
    const x = Math.floor(wa.x + wa.width - NOTI_WIDTH - PADDING)
    const y =
      this.position === 'top-right'
        ? Math.floor(wa.y + PADDING)
        : Math.floor(wa.y + wa.height - this.currentHeight - PADDING)
    this.win.setPosition(x, y, false)
  }

  /** 面板池：错峰创建 MAX_CARDS 个面板（每个约 150ms，避免阻塞） */
  private startPanelPool(): void {
    if (!this.win || this.win.isDestroyed()) return
    if (!this.nativeGlassUsable) {
      if (!isSupported() || typeof setWindowCapturePolicy !== 'function') {
        log('native glass unavailable, falling back to plain translucent cards')
        this.nativeGlassUsable = false
        return
      }
      this.nativeGlassUsable = true
      setWindowCapturePolicy(this.win, 'dda-only')
    }
    if (this.panels.length >= MAX_CARDS || this.poolTimer) return
    this.createNextPanel()
  }

  private createNextPanel(): void {
    const win = this.win
    if (!win || win.isDestroyed() || this.panels.length >= MAX_CARDS) {
      this.poolTimer = null
      return
    }
    const scale = screen.getPrimaryDisplay().scaleFactor
    const [wx, wy] = win.getPosition()
    const index = this.panels.length
    const px = Math.round((wx + CARD_INSET) * scale)
    const py = Math.round((wy + CARD_INSET + index * (CARD_HEIGHT + CARD_INSET)) * scale)
    const pw = Math.round(CARD_WIDTH * scale)
    const ph = Math.round(CARD_HEIGHT * scale)
    const lumaBands: LumaBand[] = [
      { id: 0, x: 0, y: 0, width: pw, height: ph },
      { id: 1, x: 0, y: 0, width: pw, height: Math.round(34 * scale) },
      { id: 2, x: 0, y: Math.round(40 * scale), width: pw, height: Math.max(1, ph - Math.round(40 * scale)) }
    ]
    const panel = createPanel({
      x: px,
      y: py,
      width: pw,
      height: ph,
      dpr: scale,
      cornerRadius: 16 * scale,
      blurSigma: 2 * scale,
      displacementScale: 70,
      aberrationIntensity: 1,
      saturation: 1.4,
      capturePolicy: 'dda-only',
      anchorWindow: win,
      lumaBands,
      onLuma: (bands) => this.forwardLuma(index, bands)
    })
    if (panel) {
      panel.hide(0)
      this.panels.push(panel)
      this.panelVisible.push(false)
      this.lumaLastForward.push(0)
    } else {
      log(`panel #${index} create failed`)
      return
    }
    // 错峰：每 200ms 创建一个
    this.poolTimer = setTimeout(() => {
      this.poolTimer = null
      this.createNextPanel()
    }, 200)
  }

  private forwardLuma(index: number, bands: Record<string, unknown>): void {
    const now = Date.now()
    if (now - (this.lumaLastForward[index] ?? 0) < LUMA_FORWARD_INTERVAL_MS) return
    this.lumaLastForward[index] = now
    if (this.win && !this.win.isDestroyed()) {
      this.win.webContents.send('notification:luma', { index, bands })
    }
  }

  /** 投递一条通知：窗口未就绪时挂起，渲染层 ready 后补投 */
  async deliver(data: Omit<NotificationData, 'deliveryId'>): Promise<void> {
    const deliveryId = ++this.deliverySeq
    const payload: NotificationData = { ...data, deliveryId }
    const win = await this.ensureWindow()
    if (!this.rendererReady) {
      this.pending.push(payload)
      log(`notification queued (deliveryId=${deliveryId}), waiting for renderer`)
      return
    }
    this.showNotification(win, payload)
  }

  private showNotification(win: BrowserWindow, payload: NotificationData): void {
    if (!this.windowVisible) {
      win.showInactive()
      win.setAlwaysOnTop(true, 'screen-saver')
      win.setIgnoreMouseEvents(false)
      this.windowVisible = true
    }
    win.webContents.send('notification:show', payload)
    log(
      `shown deliveryId=${payload.deliveryId} app="${payload.appName}" title="${payload.title}"`
    )
  }

  /** 渲染层就绪：补投挂起的通知 */
  handleRendererReady(): void {
    this.rendererReady = true
    const win = this.win
    if (win && !win.isDestroyed() && this.pending.length > 0) {
      for (const p of this.pending) this.showNotification(win, p)
    }
    this.pending = []
  }

  /** 渲染层 ACK：确认某条投递已被渲染 */
  handleReceived(deliveryId: number): void {
    this.pending = this.pending.filter((p) => p.deliveryId !== deliveryId)
  }

  /** 渲染层上报堆叠布局：窗口高度 + 各卡片面板对齐 */
  handleLayout(layout: StackLayout): void {
    const win = this.win
    if (!win || win.isDestroyed()) return
    const height = Math.max(NOTI_HEIGHT, Math.ceil(layout.height))
    if (Math.abs(height - this.currentHeight) > 0.5) {
      log(`layout: ${layout.cards.length} cards, window ${NOTI_WIDTH}x${height}`)
      this.currentHeight = height
      win.setSize(NOTI_WIDTH, height)
      this.positionWindow()
    }
    this.syncPanelsToWindow(layout)
  }

  /** 把面板池对齐到当前窗口位置（布局变化或窗口移动后调用） */
  private syncPanelsToWindow(layout?: StackLayout): void {
    const win = this.win
    if (!win || win.isDestroyed() || this.panels.length === 0) return
    const scale = screen.getPrimaryDisplay().scaleFactor
    const [wx, wy] = win.getPosition()
    for (let i = 0; i < this.panels.length; i++) {
      const card = layout?.cards[i]
      if (card) {
        this.panels[i].setBounds({
          x: Math.round((wx + card.x) * scale),
          y: Math.round((wy + card.y) * scale),
          width: Math.round(card.width * scale),
          height: Math.round(card.height * scale)
        })
        if (!this.panelVisible[i] && this.windowVisible) {
          this.panels[i].show(120)
          this.panelVisible[i] = true
        }
      } else if (this.panelVisible[i]) {
        this.panels[i].hide(0)
        this.panelVisible[i] = false
      }
    }
  }

  /** 卡片开始拖拽：窗口临时加宽给右滑让位，该卡片面板先淡出（玻璃"脱手"） */
  handleDragStart(index: number): void {
    const win = this.win
    if (!win || win.isDestroyed()) return
    if (win.getSize()[0] < DRAG_WIDTH) {
      win.setSize(DRAG_WIDTH, this.currentHeight)
    }
    if (this.panels[index] && this.panelVisible[index]) {
      this.panels[index].hide(120)
      this.panelVisible[index] = false
    }
  }

  /** 拖拽结束：窗口收回宽度；未划掉时面板回归 */
  handleDragEnd(index: number, dismissed: boolean): void {
    const win = this.win
    if (!win || win.isDestroyed()) return
    if (win.getSize()[0] > NOTI_WIDTH) {
      win.setSize(NOTI_WIDTH, this.currentHeight)
    }
    if (!dismissed && this.panels[index] && !this.panelVisible[index] && this.windowVisible) {
      this.panels[index].show(120)
      this.panelVisible[index] = true
    }
  }

  /** 某张卡片开始退场动画：对应面板同步淡出 */
  handleCardHide(index: number): void {
    if (this.panels[index] && this.panelVisible[index]) {
      this.panels[index].hide(240)
      this.panelVisible[index] = false
    }
  }

  /** 堆叠清空：隐藏窗口、全部面板、恢复窗口基础尺寸 */
  handleClose(): void {
    const win = this.win
    this.pending = []
    if (win && !win.isDestroyed()) {
      if (this.windowVisible) {
        win.hide()
        this.windowVisible = false
      }
      if (win.getSize()[0] !== NOTI_WIDTH || this.currentHeight !== NOTI_HEIGHT) {
        this.currentHeight = NOTI_HEIGHT
        win.setSize(NOTI_WIDTH, NOTI_HEIGHT)
        this.positionWindow()
      }
      win.setIgnoreMouseEvents(true, { forward: true })
    }
    for (let i = 0; i < this.panels.length; i++) {
      if (this.panelVisible[i]) {
        this.panels[i].hide(0)
        this.panelVisible[i] = false
      }
    }
    log('hidden')
  }

  /** 显示器 DPI/几何变化：销毁重建面板池（dpr 变化面板参数需重算） */
  handleDisplayMetricsChanged(): void {
    for (const p of this.panels) p.destroy()
    this.panels = []
    this.panelVisible = []
    this.lumaLastForward = []
    if (this.poolTimer) {
      clearTimeout(this.poolTimer)
      this.poolTimer = null
    }
    this.positionWindow()
    this.startPanelPool()
  }

  destroy(): void {
    if (this.preheatTimer) clearTimeout(this.preheatTimer)
    if (this.poolTimer) clearTimeout(this.poolTimer)
    for (const p of this.panels) p.destroy()
    this.panels = []
    try {
      shutdown()
    } catch {
      // 退出路径上的清理失败可忽略
    }
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.win = null
  }
}
