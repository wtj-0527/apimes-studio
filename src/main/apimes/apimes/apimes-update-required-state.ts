// APIMes fork layer: the latest update requirement from the APIMes heartbeat, pushed to every window
// so the renderer can show its blocking update screen (ApimesUpdateRequiredGate).
import { BrowserWindow } from 'electron'
import {
  APIMES_UPDATE_REQUIRED_CHANNEL,
  sameUpdateRequired,
  type ApimesUpdateRequired
} from '../../../shared/apimes/apimes/apimes-update-required'

let current: ApimesUpdateRequired | null = null

export function currentUpdateRequired(): ApimesUpdateRequired | null {
  return current
}

export function setUpdateRequired(next: ApimesUpdateRequired | null): void {
  if (sameUpdateRequired(current, next)) {
    return
  }
  current = next
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(APIMES_UPDATE_REQUIRED_CHANNEL, next)
    }
  }
}
