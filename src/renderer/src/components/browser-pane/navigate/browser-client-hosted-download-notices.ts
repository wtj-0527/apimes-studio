import { createElement, useEffect, type MouseEvent as ReactMouseEvent } from 'react'
import { toast } from 'sonner'
import { TransferLine } from '@/components/transfer-progress/TransferLine'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { isClientHostedBrowserPageHandle } from '@/store/slices/browser/hosts/browser-host-state'
import type {
  BrowserDownloadFinishedEvent,
  BrowserDownloadProgressEvent,
  BrowserDownloadRequestedEvent
} from '../../../../../shared/browser/guest-lifecycle/browser-guest-events'
import { formatBrowserRemoteDownloadMessage } from './browser-download-destination-toast'

/** One toast per download, so progress, completion and failure replace each other in place. */
export function browserDownloadToastId(downloadId: string): string {
  return `browser-download:${downloadId}`
}

/** The in-progress toast, with the Cancel a local page's download row offers. */
function downloadInProgressToast(downloadId: string) {
  return {
    id: browserDownloadToastId(downloadId),
    action: {
      label: translate('auto.components.browser.pane.BrowserPane.fa6ea61de3', 'Cancel'),
      onClick: (event: ReactMouseEvent) => {
        // Keep the toast so the finish event replaces it with "Download canceled."
        event.preventDefault()
        void window.api.browser.cancelDownload({ downloadId })
      }
    }
  }
}

/** Observe at app scope: downloads land remotely and outlive their panes, so missing completion would leave an unclosable loading toast. */
export function useBrowserClientHostedDownloadNotices(): void {
  useEffect(() => {
    // Claimed at request time: the finish can arrive after the page's handle is gone.
    const filenames = new Map<string, string>()
    const releaseRequested = window.api.browser.onDownloadRequested(
      (event: BrowserDownloadRequestedEvent) => {
        const handle = useAppStore.getState().remoteBrowserPageHandlesByPageId[event.browserPageId]
        if (!handle || !isClientHostedBrowserPageHandle(handle)) {
          return
        }
        filenames.set(event.downloadId, event.filename)
        toast.loading(startedMessage(event.filename), downloadInProgressToast(event.downloadId))
      }
    )
    const releaseProgress = window.api.browser.onDownloadProgress(
      (event: BrowserDownloadProgressEvent) => {
        const filename = filenames.get(event.downloadId)
        if (filename === undefined) {
          return
        }
        toast.loading(startedMessage(filename), {
          ...downloadInProgressToast(event.downloadId),
          description:
            event.receivedBytes > 0 && event.state !== 'interrupted'
              ? createElement(TransferLine, {
                  bytes: event.receivedBytes,
                  total: event.totalBytes ?? 0
                })
              : undefined
        })
      }
    )
    const releaseFinished = window.api.browser.onDownloadFinished(
      (event: BrowserDownloadFinishedEvent) => {
        const filename = filenames.get(event.downloadId)
        if (filename === undefined) {
          return
        }
        filenames.delete(event.downloadId)
        emitBrowserClientHostedDownloadNotice(event, filename)
      }
    )
    return () => {
      releaseRequested()
      releaseProgress()
      releaseFinished()
    }
  }, [])
}

function startedMessage(filename: string): string {
  return translate('browser.clientHosted.download.started', 'Downloading {{filename}}…', {
    filename
  })
}

export function emitBrowserClientHostedDownloadNotice(
  event: BrowserDownloadFinishedEvent,
  filename: string
): void {
  // Sonner merges updates into the toast with this id, so drop the in-progress Cancel and line explicitly.
  const options = {
    id: browserDownloadToastId(event.downloadId),
    action: undefined,
    description: undefined
  }
  if (event.status === 'completed') {
    toast.success(
      event.remoteDestination
        ? formatBrowserRemoteDownloadMessage(event.remoteDestination)
        : translate('browser.clientHosted.download.completed', 'Downloaded {{filename}}', {
            filename
          }),
      options
    )
    return
  }
  toast.error(
    event.error ||
      (event.status === 'canceled'
        ? translate('browser.clientHosted.download.canceled', 'Download canceled.')
        : translate('browser.clientHosted.download.failed', "Couldn't finish the download.")),
    options
  )
}
