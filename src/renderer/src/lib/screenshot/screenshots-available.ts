import { isWebClientLocation } from '@/app-shell/platform/web-client-location'

/** Desktop only: a browser or phone has no screen of this computer to capture. */
export function screenshotsAvailable(): boolean {
  return !isWebClientLocation() && window.api.nativeChat.screenshot !== undefined
}
