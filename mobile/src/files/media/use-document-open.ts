import { useCallback, useEffect, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { onPageAppInactive } from '../../mobile-web-shell/bridge/page-lifecycle/bridge-app-inactive'
import {
  DocumentHostOutdatedError,
  DocumentOpenRefusedError,
  type DocumentKind,
  type DocumentOpener
} from '../../platform/document-viewing/document-opener-contract'
import { translate } from '../../i18n/mobile-i18n'

export type DocumentOpenFailure = { message: string; retryable: boolean; hostOutdated: boolean }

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
  const stopPending = useRef<(() => void) | null>(null)
  const stop = useCallback(() => stopPending.current?.(), [])
  const run = (start: (opener: DocumentOpener) => Promise<void>) => {
    if (!opener) {
      return
    }
    stop()
    let pending = true
    const settle = (next: DocumentOpenState) => {
      if (pending) {
        pending = false
        setState(next)
      }
    }
    stopPending.current = () => {
      if (pending) {
        opener.cancel()
      }
      settle({ status: 'idle' })
    }
    setState({ status: 'opening' })
    start(opener).then(
      () => {
        settle({ status: 'idle' })
        onOpened?.()
      },
      (error: unknown) => {
        if (!pending) {
          return
        }
        const failure = {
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
  useEffect(() => onPageAppInactive(stop), [stop])
  // A recycled transcript row takes another file.
  useEffect(() => stop, [attachmentPath, stop])
  return {
    state,
    stop,
    open: () => run((from) => from.open(file)),
    openElsewhere: () => run((from) => from.open(file, { elsewhere: true }))
  }
}
