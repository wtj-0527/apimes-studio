import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import type { ScreenshotBridge } from '#shared/screenshot/screenshot-contract'

/** Undefined wherever the page runs without the desktop chat bridge. */
export function getScreenshotBridge(): ScreenshotBridge | undefined {
  return window.api.nativeChat?.screenshot
}

/** Desktop only: a browser or phone has no screen of this computer to capture. */
export function screenshotsAvailable(): boolean {
  return !isWebClientLocation() && getScreenshotBridge() !== undefined
}
