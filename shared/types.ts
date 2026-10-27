export interface NotificationData {
  /** 系统通知 id（监听器侧的 UserNotification.Id） */
  id: number
  /** 主进程递增投递序号，用于 ACK 去重 */
  deliveryId: number
  /** 来源应用显示名，如 "微信" / "QQ" */
  appName: string
  /** 来源应用 id（AppInfo.Id） */
  appId: string
  /** 通知标题（通常是发送人或会话名） */
  title: string
  /** 通知正文 */
  content: string
  /** 到达时间戳（ms） */
  timestamp: number
  /** 头像图片（file:/// 或 http URL，来自 toast XML 的 image） */
  avatarPath?: string
}

export interface GlassRect {
  x: number
  y: number
  width: number
  height: number
}

/** 堆叠布局：每张卡片的实测矩形（窗口 CSS 坐标）+ 内容总高 */
export interface StackLayout {
  cards: GlassRect[]
  height: number
}

/** 每个玻璃面板（对应一张卡片）的亮度采样事件 */
export interface LumaEvent {
  index: number
  bands: Record<string, LumaBandStats>
}

export interface LumaBandStats {
  r: number
  g: number
  b: number
  darkTail: number
  lightTail: number
}

export interface NotiApi {
  onShow(cb: (data: NotificationData) => void): () => void
  onLuma(cb: (payload: LumaEvent) => void): () => void
  layout(info: StackLayout): void
  dragStart(index: number): void
  dragEnd(index: number, dismissed: boolean): void
  cardHide(index: number): void
  close(): void
  ready(): void
  received(deliveryId: number): void
}

declare global {
  interface Window {
    notiApi: NotiApi
  }
}
