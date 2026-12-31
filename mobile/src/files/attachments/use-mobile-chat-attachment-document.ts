import { useCallback, useEffect, useRef, useState } from 'react'
import type { AttachmentTextRead } from '../../../../src/shared/attachment-text/attachment-text-source'
import { useAppActive } from '../../hooks/use-now'
import { useRouteShown } from '../../navigation/route-shown'
import { invalidAttachmentReply } from './mobile-chat-attachment-errors'
import {
  readMobileChatAttachmentDocument,
  type AttachmentDocumentLoad,
  type MobileChatAttachmentDocumentContent
} from './mobile-chat-attachment-document-read'

/** `again`: an earlier try found nothing to show, so what this phone holds of the file is shown meanwhile. */
export type MobileChatAttachmentDocumentState =
  | { status: 'loading'; again: boolean }
  | { status: 'waiting' }
  | ({ status: 'ready' } & MobileChatAttachmentDocumentContent)
  | { status: 'error'; message: string }

export type AttachmentDocumentKind = 'markdown' | 'html' | 'svg' | 'text'

/** Reads a chat's document, and again at `retry`, keeping the one on screen until there is a newer. */
export function useMobileChatAttachmentDocument(
  read: AttachmentTextRead & { connected: boolean },
  hostId: string,
  path: string,
  kind: AttachmentDocumentKind
): {
  state: MobileChatAttachmentDocumentState
  /** The whole text; null while there is none, or only part of it. */
  hostText: string | null
  /** It was tried, and there is no whole text to show. */
  unread: boolean
  visible: boolean
  retry: () => void
} {
  const shownRoute = useRouteShown()
  const visible = useAppActive() && shownRoute
  const canLoad = kind !== 'html' || visible
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<MobileChatAttachmentDocumentState>({
    status: 'loading',
    again: false
  })
  const loadRef = useRef<(AttachmentDocumentLoad & { key: string; settled?: number }) | null>(null)

  useEffect(() => {
    if (!canLoad) {
      return
    }
    const key = `${hostId}\0${path}`
    if (loadRef.current?.key !== key) {
      if (loadRef.current) {
        setState({ status: 'loading', again: false })
      }
      loadRef.current = { key }
    }
    const load = loadRef.current
    if (load.settled === attempt) {
      return
    }
    if (!read.connected) {
      setState((shown) => (shown.status === 'ready' ? shown : { status: 'waiting' }))
      return
    }
    const controller = new AbortController()
    // A newer version replaces the one on screen without a blank page between.
    setState((shown) =>
      shown.status === 'ready'
        ? shown
        : { status: 'loading', again: shown.status !== 'loading' || shown.again }
    )
    void readMobileChatAttachmentDocument(read, path, controller.signal, load).then(
      (result) => {
        if (!controller.signal.aborted) {
          load.settled = attempt
          setState({ status: 'ready', ...result })
        }
      },
      (error: unknown) => {
        if (controller.signal.aborted) {
          return
        }
        if (kind === 'html' && invalidAttachmentReply(error)) {
          load.partial = undefined
          load.settled = attempt
        }
        setState((shown) =>
          shown.status === 'ready'
            ? shown
            : {
                status: 'error',
                message:
                  error instanceof Error ? error.message : 'Unable to open attachment. Try again.'
              }
        )
      }
    )
    return () => {
      controller.abort()
    }
  }, [attempt, canLoad, hostId, kind, path, read])

  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  const hostText = state.status === 'ready' && !state.truncated ? state.content : null
  const unread = hostText === null && !(state.status === 'loading' && !state.again)
  return { state, hostText, unread, visible, retry }
}
