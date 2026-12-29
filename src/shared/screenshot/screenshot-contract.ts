import type { UiLanguage } from '../i18n/ui-language'

export const SCREENSHOT_IPC_CHANNELS = [
  'screenshot:capture',
  'screenshot:answerOffer',
  'screenshot:shortcutStatus'
] as const
export const SCREENSHOT_OFFER_CHANNEL = 'screenshot:offer'
export const SCREENSHOT_NOTICE_CHANNEL = 'screenshot:notice'
export const SCREENSHOT_SHORTCUT_STATUS_CHANNEL = 'screenshot:shortcutStatusChanged'

export const SCREENSHOT_OVERLAY_READY_CHANNEL = 'screenshot-overlay:ready'
export const SCREENSHOT_OVERLAY_FRAME_CHANNEL = 'screenshot-overlay:frame'
export const SCREENSHOT_OVERLAY_PAINTED_CHANNEL = 'screenshot-overlay:painted'
export const SCREENSHOT_OVERLAY_CLAIM_CHANNEL = 'screenshot-overlay:claim'
export const SCREENSHOT_OVERLAY_FINISH_CHANNEL = 'screenshot-overlay:finish'
export const SCREENSHOT_OVERLAY_CANCEL_CHANNEL = 'screenshot-overlay:cancel'

export type ScreenshotFailure = 'permission-needed' | 'unsupported' | 'failed'

export type ScreenshotResult =
  /** `copied`: the clipboard has it too. */
  | { status: 'captured'; png: Uint8Array; copied: boolean }
  | { status: 'cancelled' | 'busy' | ScreenshotFailure }

export type ScreenshotNotice = 'copied' | 'copy-failed' | ScreenshotFailure

/** `taken`: another app or APIMes copy owns the chord. `invalid`: the OS can't watch for it. */
export type ScreenshotShortcutStatus = 'active' | 'off' | 'taken' | 'invalid' | 'unavailable'

export type ScreenshotBridge = {
  /** Asks main to freeze the screens and let the user pick, mark and finish a region. */
  capture: () => Promise<ScreenshotResult>
  /** A shortcut capture looking for a chat box; answering true returns its PNG once. */
  onOffer: (listener: (offerId: string) => void) => () => void
  answerOffer: (offerId: string, accept: boolean) => Promise<Uint8Array | null>
  onNotice: (listener: (notice: ScreenshotNotice) => void) => () => void
  shortcutStatus: () => Promise<ScreenshotShortcutStatus>
  onShortcutStatus: (listener: (status: ScreenshotShortcutStatus) => void) => () => void
}

/** One display's frozen picture, as top-down BGRA rows. */
export type ScreenshotOverlayFrame = {
  width: number
  height: number
  bgra: Uint8Array
  /** Height the menu bar or notch covers, where the toolbar must not sit. */
  topInset: number
  dark: boolean
  language: UiLanguage
  mac: boolean
}

export type ScreenshotOverlayBridge = {
  onFrame: (listener: (frame: ScreenshotOverlayFrame) => void) => void
  /** The frozen picture is drawn, so the window can show without a flash. */
  painted: () => void
  /** The user started a region here, so the other displays' overlays close. */
  claim: () => void
  /** Null when the picture could not be made, which main reports as a failure. */
  finish: (png: Uint8Array | null) => void
  cancel: () => void
}
