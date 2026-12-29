import { contextBridge, ipcRenderer } from 'electron'
import {
  SCREENSHOT_OVERLAY_CANCEL_CHANNEL,
  SCREENSHOT_OVERLAY_CLAIM_CHANNEL,
  SCREENSHOT_OVERLAY_FINISH_CHANNEL,
  SCREENSHOT_OVERLAY_FRAME_CHANNEL,
  SCREENSHOT_OVERLAY_PAINTED_CHANNEL,
  SCREENSHOT_OVERLAY_READY_CHANNEL,
  type ScreenshotOverlayBridge,
  type ScreenshotOverlayFrame
} from '#shared/screenshot/screenshot-contract'

contextBridge.exposeInMainWorld('screenshotOverlay', {
  onFrame: (listener) => {
    ipcRenderer.once(SCREENSHOT_OVERLAY_FRAME_CHANNEL, (_event, frame: ScreenshotOverlayFrame) =>
      listener(frame)
    )
    ipcRenderer.send(SCREENSHOT_OVERLAY_READY_CHANNEL)
  },
  painted: () => ipcRenderer.send(SCREENSHOT_OVERLAY_PAINTED_CHANNEL),
  claim: () => ipcRenderer.send(SCREENSHOT_OVERLAY_CLAIM_CHANNEL),
  finish: (png) => ipcRenderer.send(SCREENSHOT_OVERLAY_FINISH_CHANNEL, png),
  cancel: () => ipcRenderer.send(SCREENSHOT_OVERLAY_CANCEL_CHANNEL)
} satisfies ScreenshotOverlayBridge)
