import type { IpcMainInvokeEvent } from 'electron'
import { BrowserWindow } from 'electron'
import type {
  SCREENSHOT_IPC_CHANNELS,
  ScreenshotResult
} from '#shared/screenshot/screenshot-contract'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { isFullTrustRendererSender } from '../renderer-requests/main-renderer-sender-trust'
import { isBackgroundLaunch } from '../../window/activation/foreground-activation-policy'
import { answerScreenshotOffer } from '../../window/screenshot/screenshot-delivery'
import {
  SCREENSHOT_BUTTON_SETTLE_MS,
  takeScreenshot
} from '../../window/screenshot/screenshot-session'
import { screenshotShortcutStatus } from '../../window/screenshot/screenshot-shortcut'

/** Only an app window's own page: never a frame, webview, plugin view or companion window. */
export function assertScreenshotSender(event: IpcMainInvokeEvent): void {
  if (
    !isFullTrustRendererSender(event.sender) ||
    event.senderFrame === null ||
    event.senderFrame !== event.sender.mainFrame
  ) {
    throw new Error('Unauthorized screenshot IPC sender')
  }
}

async function captureForWindow(event: IpcMainInvokeEvent): Promise<ScreenshotResult> {
  assertScreenshotSender(event)
  const window = BrowserWindow.fromWebContents(event.sender)
  // A button press always comes from the window in front; anything else isn't the user asking.
  if (!window?.isFocused() || isBackgroundLaunch()) {
    return { status: 'cancelled' }
  }
  const gone = new AbortController()
  const abort = (): void => gone.abort()
  event.sender.once('destroyed', abort)
  event.sender.once('render-process-gone', abort)
  try {
    return await takeScreenshot({ signal: gone.signal, settleMs: SCREENSHOT_BUTTON_SETTLE_MS })
  } finally {
    event.sender.off('destroyed', abort)
    event.sender.off('render-process-gone', abort)
    if (!window.isDestroyed()) {
      window.focus()
    }
  }
}

export function registerScreenshotChannels(
  ipc: IpcHandleRegistrar<(typeof SCREENSHOT_IPC_CHANNELS)[number]>
): void {
  ipc.handle('screenshot:capture', captureForWindow)
  ipc.handle('screenshot:answerOffer', (event, offerId: unknown, accept: unknown) => {
    assertScreenshotSender(event)
    return answerScreenshotOffer(event.sender, offerId, accept)
  })
  ipc.handle('screenshot:shortcutStatus', (event) => {
    assertScreenshotSender(event)
    return screenshotShortcutStatus()
  })
}
