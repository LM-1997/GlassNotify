import { contextBridge, ipcRenderer } from 'electron'
import type { GlassRect, LumaEvent, NotificationData, StackLayout } from '../shared/types'

const notiApi = {
  onShow(cb: (data: NotificationData) => void): () => void {
    const listener = (_e: Electron.IpcRendererEvent, data: NotificationData) => cb(data)
    ipcRenderer.on('notification:show', listener)
    return () => ipcRenderer.removeListener('notification:show', listener)
  },
  onLuma(cb: (payload: LumaEvent) => void): () => void {
    const listener = (_e: Electron.IpcRendererEvent, payload: LumaEvent) => cb(payload)
    ipcRenderer.on('notification:luma', listener)
    return () => ipcRenderer.removeListener('notification:luma', listener)
  },
  layout(info: StackLayout): void {
    ipcRenderer.send('notification:layout', info)
  },
  dragStart(index: number): void {
    ipcRenderer.send('notification:dragStart', index)
  },
  dragEnd(index: number, dismissed: boolean): void {
    ipcRenderer.send('notification:dragEnd', index, dismissed)
  },
  cardHide(index: number): void {
    ipcRenderer.send('notification:cardHide', index)
  },
  close(): void {
    ipcRenderer.send('notification:close')
  },
  ready(): void {
    ipcRenderer.send('notification:ready')
  },
  received(deliveryId: number): void {
    ipcRenderer.send('notification:received', deliveryId)
  }
}

export interface AppSettingsDto {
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

export interface HistoryEntryDto {
  id: number
  time: number
  appName: string
  title: string
  content: string
  source: string
}

export interface NetInfoDto {
  lanIp: string
  port: number
  token: string
}

const settingsApi = {
  get(): Promise<AppSettingsDto> {
    return ipcRenderer.invoke('settings:get')
  },
  set(patch: Partial<AppSettingsDto>): Promise<AppSettingsDto> {
    return ipcRenderer.invoke('settings:set', patch)
  },
  sendTest(): void {
    ipcRenderer.send('settings:send-test')
  },
  historyList(limit?: number): Promise<HistoryEntryDto[]> {
    return ipcRenderer.invoke('history:list', limit)
  },
  historyClear(): Promise<void> {
    return ipcRenderer.invoke('history:clear')
  },
  netInfo(): Promise<NetInfoDto> {
    return ipcRenderer.invoke('net:info')
  },
  soundsMap(): Promise<Record<string, string>> {
    return ipcRenderer.invoke('sounds:map')
  },
  importSound(key: string): Promise<{ ok: boolean; error?: string }> {
    return ipcRenderer.invoke('sounds:import', key)
  },
  removeCustomSound(key: string): Promise<{ ok: boolean }> {
    return ipcRenderer.invoke('sounds:remove-custom', key)
  },
  customSoundList(): Promise<Record<string, boolean>> {
    return ipcRenderer.invoke('sounds:custom-list')
  }
}

contextBridge.exposeInMainWorld('notiApi', notiApi)
contextBridge.exposeInMainWorld('settingsApi', settingsApi)

export type NotiApi = typeof notiApi
export type SettingsApi = typeof settingsApi
