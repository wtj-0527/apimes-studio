import { app, Notification, shell, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import {
  SCREENSHOT_NOTICE_CHANNEL,
  SCREENSHOT_OFFER_CHANNEL,
  type ScreenshotNotice
} from '#shared/screenshot/screenshot-contract'
import { translateMain } from '../../i18n/main-i18n'
import { safelyFocusApp, safelyRevealWindow } from '../activation/focus-existing-window'
import {
  appWindowFocusRank,
  focusedWindow,
  fullAppWindows,
  isAppWindowRendererCrashed
} from '../app-window-registry'

const SCREEN_RECORDING_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
const OFFER_TIMEOUT_MS = 2_000

type Offer = {
  sender: Pick<WebContents, 'id'>
  png: Uint8Array
  settle: (accepted: boolean) => void
}
const offers = new Map<string, Offer>()
const liveNotifications = new Set<Notification>()

/** Hands the PNG over once, only to the window it was offered to, and only while that offer is open. */
export function answerScreenshotOffer(
  sender: Pick<WebContents, 'id'>,
  offerId: unknown,
  accept: unknown
): Uint8Array | null {
  const offer = typeof offerId === 'string' ? offers.get(offerId) : undefined
  if (!offer || offer.sender.id !== sender.id) {
    return null
  }
  offer.settle(accept === true)
  return accept === true ? offer.png : null
}

/** Whether `contents` has an open chat box and took the picture; a late answer finds the offer gone. */
export function offerScreenshot(
  contents: Pick<WebContents, 'id' | 'send'>,
  png: Uint8Array
): Promise<boolean> {
  const id = randomUUID()
  return new Promise((resolve) => {
    const settle = (accepted: boolean): void => {
      clearTimeout(timer)
      offers.delete(id)
      resolve(accepted)
    }
    const timer = setTimeout(() => settle(false), OFFER_TIMEOUT_MS)
    offers.set(id, { sender: contents, png, settle })
    contents.send(SCREENSHOT_OFFER_CHANNEL, id)
  })
}

function noticeText(notice: ScreenshotNotice): string {
  switch (notice) {
    case 'copied':
      return translateMain(
        'screenshot.copied',
        'Screenshot copied to the clipboard. No chat was open to add it to.'
      )
    case 'copy-failed':
      return translateMain('screenshot.copyFailed', 'Couldn’t copy the screenshot. Try again.')
    case 'permission-needed':
      return translateMain(
        'screenshot.permissionNeeded',
        'Allow APIMes Studio under System Settings > Privacy & Security > Screen Recording, then reopen the app to take screenshots.'
      )
    case 'unsupported':
      return translateMain(
        'screenshot.unsupported',
        'Screenshots aren’t available on Wayland. Sign in with an X11 session to use them.'
      )
    case 'failed':
      return translateMain('screenshot.failed', 'Couldn’t take the screenshot. Try again.')
  }
}

/** In the app when it is in front, otherwise a system notification the user can see where they are. */
export function showScreenshotNotice(notice: ScreenshotNotice, focused = focusedWindow()): void {
  if (focused?.trust === 'full') {
    focused.window.webContents.send(SCREENSHOT_NOTICE_CHANNEL, notice)
    return
  }
  if (!Notification.isSupported()) {
    return
  }
  const notification = new Notification({
    title: translateMain('screenshot.title', 'Screenshot'),
    body: noticeText(notice)
  })
  liveNotifications.add(notification)
  const drop = (): void => void liveNotifications.delete(notification)
  notification.on('close', drop)
  notification.on('failed', drop)
  notification.on('click', () => {
    drop()
    if (notice === 'permission-needed') {
      void shell.openExternal(SCREEN_RECORDING_SETTINGS_URL)
    }
  })
  notification.show()
}

/** Puts a shortcut capture in the most recently used open chat box, coming forward only if the user was in APIMes. */
export async function deliverScreenshot(
  { png, copied }: { png: Uint8Array; copied: boolean },
  startedInApp: boolean
): Promise<void> {
  const windows = fullAppWindows()
    .filter((entry) => !isAppWindowRendererCrashed(entry))
    .sort((a, b) => appWindowFocusRank(b) - appWindowFocusRank(a))
  for (const entry of windows) {
    const { window } = entry
    if (!window.isDestroyed() && (await offerScreenshot(window.webContents, png))) {
      if (startedInApp) {
        safelyFocusApp(app)
        safelyRevealWindow(window)
      }
      if (!copied) {
        showScreenshotNotice('copy-failed', startedInApp ? entry : null)
      }
      return
    }
  }
  showScreenshotNotice(copied ? 'copied' : 'copy-failed')
}
