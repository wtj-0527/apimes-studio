import { useCallback, useEffect, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { onPageAppInactive } from '../../mobile-web-shell/bridge/page-lifecycle/bridge-app-inactive'
import type { DocumentOpenFault } from '../../diagnostics/document-open-fault'
import { recordDocumentOpenFault } from '../../diagnostics/document-open-fault-log'
import {
  DocumentHostOutdatedError,
  DocumentOpenFailedError,
  DocumentOpenRefusedError,
  type DocumentKind,
  type DocumentOpener
} from '../../platform/document-viewing/document-opener-contract'
import { documentOpenInterruptedCopy } from '../../platform/document-viewing/document-open-failure-copy'
import { translate } from '../../i18n/mobile-i18n'

export type DocumentOpenFailure = {
  message: string
  retryable: boolean
  hostOutdated: boolean
  fault?: DocumentOpenFault | null
}

export type DocumentOpenState =
  | { status: 'opening' }
  | { status: 'idle' }
  | ({ status: 'failed' } & DocumentOpenFailure)

function openFailedCopy(kind: DocumentKind): string {
  return kind === 'pdf'
    ? translate('files.pdfPreview.openFailed', 'Unable to open this PDF')
    : translate('files.documentPreview.openFailed', 'Unable to open this document')
}

// A card's failed open, shown with its reason by the preview the card then opens.
const cardFailures = new Map<string, DocumentOpenFailure>()

export function leaveDocumentOpenFailure(path: string, failure: DocumentOpenFailure): void {
  cardFailures.set(path, failure)
}

/** Opens a document in the phone's viewer, and stops a download still running when its screen is left. */
export function useDocumentOpen({
  kind,
  opener,
  file,
  onOpened,
  onFailed
}: {
  kind: DocumentKind
  opener: DocumentOpener | null
  file: Parameters<DocumentOpener['open']>[0]
  onOpened?: () => void
  /** Takes a failure over instead of leaving it in `state`. */
  onFailed?: (failure: DocumentOpenFailure) => void
}) {
  const attachmentPath = 'attachmentPath' in file ? file.attachmentPath : null
  const [state, setState] = useState<DocumentOpenState>(() => {
    const left = attachmentPath && !onFailed ? cardFailures.get(attachmentPath) : undefined
    return left ? { status: 'failed', ...left } : { status: 'idle' }
  })
  useEffect(() => {
    if (attachmentPath) {
      cardFailures.delete(attachmentPath)
    }
  }, [attachmentPath])
  const pendingOpen = useRef<{ stop: () => void; interrupt: () => void } | null>(null)
  const stop = useCallback(() => pendingOpen.current?.stop(), [])
  const interrupt = useCallback(() => pendingOpen.current?.interrupt(), [])
  const run = (start: (opener: DocumentOpener) => Promise<void>) => {
    if (!opener) {
      return
    }
    stop()
    let pending = true
    let left = false
    const settle = (next: DocumentOpenState) => {
      if (pending) {
        pending = false
        setState(next)
      }
    }
    const end = (next: DocumentOpenState) => {
      if (pending) {
        opener.cancel()
      }
      settle(next)
    }
    pendingOpen.current = {
      stop: () => {
        left = true
        end({ status: 'idle' })
      },
      interrupt: () =>
        end(
          onFailed
            ? { status: 'idle' }
            : {
                status: 'failed',
                message: documentOpenInterruptedCopy(),
                retryable: true,
                hostOutdated: false
              }
        )
    }
    setState({ status: 'opening' })
    start(opener).then(
      () => {
        if (left) {
          return
        }
        // The app it opened in can put this one in the background, which had ended the wait.
        pending = false
        setState({ status: 'idle' })
        onOpened?.()
      },
      (error: unknown) => {
        if (!pending) {
          return
        }
        const fault = error instanceof DocumentOpenFailedError ? error.fault : null
        // Older phone apps neither accept the record nor copy it.
        if (fault?.app) {
          void recordDocumentOpenFault(fault)
        }
        const failure = {
          fault,
          message: error instanceof Error ? error.message : openFailedCopy(kind),
          retryable: !(error instanceof DocumentOpenRefusedError),
          hostOutdated: error instanceof DocumentHostOutdatedError
        }
        settle(onFailed ? { status: 'idle' } : { status: 'failed', ...failure })
        onFailed?.(failure)
      }
    )
  }
  // Hidden stack screens stay mounted, so blur, unmount and app backgrounding stop an open still downloading.
  useFocusEffect(useCallback(() => stop, [stop]))
  useEffect(() => onPageAppInactive(interrupt), [interrupt])
  // A recycled transcript row takes another file.
  useEffect(() => stop, [attachmentPath, stop])
  return {
    state,
    stop,
    open: () => run((from) => from.open(file)),
    openElsewhere: () => run((from) => from.open(file, { elsewhere: true }))
  }
}
