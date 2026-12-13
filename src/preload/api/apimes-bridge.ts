import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../api-types'
import {
  APIMES_UPDATE_REQUIRED_CHANNEL,
  type ApimesUpdateRequired
} from '../../shared/apimes/apimes/apimes-update-required'

export const apimesApi = {
  getStatus: () => ipcRenderer.invoke('apimes:getStatus'),
  startDeviceLogin: () => ipcRenderer.invoke('apimes:startDeviceLogin'),
  pollDeviceLogin: (deviceCode) => ipcRenderer.invoke('apimes:pollDeviceLogin', deviceCode),
  connectKey: (apiKey) => ipcRenderer.invoke('apimes:connectKey', apiKey),
  disconnect: () => ipcRenderer.invoke('apimes:disconnect'),
  getUsage: () => ipcRenderer.invoke('apimes:getUsage'),
  setUnifiedSeat: (orderNo, enabled) =>
    ipcRenderer.invoke('apimes:setUnifiedSeat', orderNo, enabled),
  listAnnouncements: () => ipcRenderer.invoke('apimes:listAnnouncements'),
  markAnnouncementRead: (id) => ipcRenderer.invoke('apimes:markAnnouncementRead', id),
  getUpdateRequired: () => ipcRenderer.invoke('apimes:getUpdateRequired'),
  onUpdateRequired: (callback) => {
    const listener = (_event: unknown, required: ApimesUpdateRequired | null): void =>
      callback(required)
    ipcRenderer.on(APIMES_UPDATE_REQUIRED_CHANNEL, listener)
    return () => {
      ipcRenderer.removeListener(APIMES_UPDATE_REQUIRED_CHANNEL, listener)
    }
  }
} satisfies PreloadApi['apimes']
