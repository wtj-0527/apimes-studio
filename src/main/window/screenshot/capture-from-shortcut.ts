import { BrowserWindow } from 'electron'
import { deliverScreenshot, showScreenshotNotice } from './screenshot-delivery'
import { takeScreenshot } from './screenshot-session'

/** The system-wide chord: the user may be in any app, so results and refusals go wherever they are. */
export async function captureFromShortcut(): Promise<void> {
  // Read before the overlay takes focus.
  const startedInApp = BrowserWindow.getFocusedWindow() !== null
  const result = await takeScreenshot({ signal: new AbortController().signal })
  if (result.status === 'captured') {
    await deliverScreenshot(result, startedInApp).catch((error: unknown) => {
      console.error('[screenshot] Could not hand over the picture:', error)
      showScreenshotNotice('failed')
    })
  } else if (result.status !== 'cancelled' && result.status !== 'busy') {
    showScreenshotNotice(result.status)
  }
}
