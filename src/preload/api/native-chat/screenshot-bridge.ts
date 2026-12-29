import { ipcRenderer } from 'electron'
import {
  SCREENSHOT_NOTICE_CHANNEL,
  SCREENSHOT_OFFER_CHANNEL,
  SCREENSHOT_SHORTCUT_STATUS_CHANNEL,
  type ScreenshotBridge
} from '#shared/screenshot/screenshot-contract'

function listen<T>(channel: string, listener: (value: T) => void): () => void {
  const onMessage = (_event: Electron.IpcRendererEvent, value: T): void => listener(value)
  ipcRenderer.on(channel, onMessage)
  return () => {
    ipcRenderer.removeListener(channel, onMessage)
  }
}

export const screenshotBridge: ScreenshotBridge = {
  capture: () => ipcRenderer.invoke('screenshot:capture'),
  onOffer: (listener) => listen(SCREENSHOT_OFFER_CHANNEL, listener),
  answerOffer: (offerId, accept) => ipcRenderer.invoke('screenshot:answerOffer', offerId, accept),
  onNotice: (listener) => listen(SCREENSHOT_NOTICE_CHANNEL, listener),
  shortcutStatus: () => ipcRenderer.invoke('screenshot:shortcutStatus'),
  onShortcutStatus: (listener) => listen(SCREENSHOT_SHORTCUT_STATUS_CHANNEL, listener)
}
