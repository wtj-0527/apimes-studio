// APIMes fork layer: lets the update card stop a running download (Cancel) or start it over when it
// stalls (Retry). electron-updater rejects a cancelled download without emitting 'error'.
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import { createUpdateCancellationToken } from '../electron-updater-loader'

/** The in-flight download's cancel token, the 'available' status it started from, and whether a
 *  cancel should start the download again. */
export type DownloadCancel = {
  token: ReturnType<typeof createUpdateCancellationToken>
  from: UpdateStatus
  retry: boolean
}

// Without a token (the updater module could not provide one) the download simply cannot be cancelled.
export function newDownloadCancel(from: UpdateStatus): DownloadCancel | null {
  try {
    return { token: createUpdateCancellationToken(), from, retry: false }
  } catch {
    return null
  }
}
