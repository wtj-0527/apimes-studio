import type { ScreenshotShortcutStatus } from '#shared/screenshot/screenshot-contract'

/** Fixtures run on the web bridge, which has no screenshots; this turns the desktop controls on. */
export function stubScreenshotBridge(status: ScreenshotShortcutStatus = 'active'): void {
  window.api.nativeChat.screenshot = {
    capture: async () => ({ status: 'cancelled' }),
    onOffer: () => () => {},
    answerOffer: async () => null,
    onNotice: () => () => {},
    shortcutStatus: async () => status,
    onShortcutStatus: () => () => {}
  }
}
