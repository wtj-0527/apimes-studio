import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../api-types'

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
  markAnnouncementRead: (id) => ipcRenderer.invoke('mesApimes:markAnnouncementRead', id)
} satisfies PreloadApi['mesApimes']
