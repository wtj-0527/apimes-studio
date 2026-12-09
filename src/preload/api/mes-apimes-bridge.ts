import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../api-types'
import {
  APIMES_UPDATE_REQUIRED_CHANNEL,
  type ApimesUpdateRequired
} from '../../shared/mes/apimes/apimes-update-required'

export const mesApimesApi = {
  getStatus: () => ipcRenderer.invoke('mesApimes:getStatus'),
  startDeviceLogin: () => ipcRenderer.invoke('mesApimes:startDeviceLogin'),
  pollDeviceLogin: (deviceCode) => ipcRenderer.invoke('mesApimes:pollDeviceLogin', deviceCode),
  connectKey: (apiKey) => ipcRenderer.invoke('mesApimes:connectKey', apiKey),
  disconnect: () => ipcRenderer.invoke('mesApimes:disconnect'),
  getUsage: () => ipcRenderer.invoke('mesApimes:getUsage'),
  setUnifiedSeat: (orderNo, enabled) =>
    ipcRenderer.invoke('mesApimes:setUnifiedSeat', orderNo, enabled),
  listAnnouncements: () => ipcRenderer.invoke('mesApimes:listAnnouncements'),
  markAnnouncementRead: (id) => ipcRenderer.invoke('mesApimes:markAnnouncementRead', id),
  getUpdateRequired: () => ipcRenderer.invoke('mesApimes:getUpdateRequired'),
  onUpdateRequired: (callback) => {
    const listener = (_event: unknown, required: ApimesUpdateRequired | null): void =>
      callback(required)
    ipcRenderer.on(APIMES_UPDATE_REQUIRED_CHANNEL, listener)
    return () => {
      ipcRenderer.removeListener(APIMES_UPDATE_REQUIRED_CHANNEL, listener)
    }
  }
} satisfies PreloadApi['mesApimes']
