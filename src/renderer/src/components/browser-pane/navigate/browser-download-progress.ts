import type {
  BrowserDownloadRequestedEvent,
  BrowserDownloadProgressEvent
} from '../../../../../shared/browser/guest-lifecycle/browser-guest-events'

export type BrowserDownloadState = Omit<BrowserDownloadRequestedEvent, 'status' | 'savePath'> & {
  receivedBytes: number
  status: 'downloading' | 'completed' | 'failed' | 'canceled'
  savePath: string | null
  error: string | null
  progressState: BrowserDownloadProgressEvent['state']
  completedAt: number | null
}
