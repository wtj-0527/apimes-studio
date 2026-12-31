import { useCallback, useEffect, useRef, useState } from 'react'
import type { AttachmentTextRead } from '../../../../src/shared/attachment-text/attachment-text-source'
import {
  readMobileChatAttachmentDocument,
  type MobileChatAttachmentDocumentContent
} from './mobile-chat-attachment-document-read'

/** `again`: an earlier try found nothing to show, so what this phone holds of the file is shown meanwhile. */
export type MobileChatAttachmentDocumentState =
  | { status: 'loading'; again: boolean }
  | { status: 'waiting' }
  | ({ status: 'ready' } & MobileChatAttachmentDocumentContent)
  | { status: 'error'; message: string }

/** Reads a chat's document, and again at `retry`, keeping the one on screen until there is a newer. */
export function useMobileChatAttachmentDocument(
  read: AttachmentTextRead,
  path: string,
  connected: boolean
): {
  state: MobileChatAttachmentDocumentState
  /** The whole text; null while there is none, or only part of it. */
  hostText: string | null
  /** It was tried, and there is no whole text to show. */
  unread: boolean
  retry: () => void
} {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<MobileChatAttachmentDocumentState>({
    status: 'loading',
    again: false
  })
  const stateRef = useRef(state)
  const loadedKeyRef = useRef<string | null>(null)
  useEffect(() => {
    stateRef.current = state
  })

  useEffect(() => {
    const loadKey = `${path}\0${attempt}`
    if (loadedKeyRef.current === loadKey && stateRef.current.status === 'ready') {
      return
    }
    if (!connected) {
      setState({ status: 'waiting' })
      return
    }
    loadedKeyRef.current = loadKey
    const controller = new AbortController()
    // A newer version replaces the one on screen without a blank page between.
    setState((shown) =>
      shown.status === 'ready'
        ? shown
        : { status: 'loading', again: shown.status !== 'loading' || shown.again }
    )
    void readMobileChatAttachmentDocument(read, path, controller.signal).then(
      (result) => !controller.signal.aborted && setState({ status: 'ready', ...result }),
      (error: unknown) =>
        !controller.signal.aborted &&
        setState((shown) =>
          shown.status === 'ready'
            ? shown
            : {
                status: 'error',
                message:
                  error instanceof Error ? error.message : 'Unable to open attachment. Try again.'
              }
        )
    )
    return () => {
      controller.abort()
    }
  }, [attempt, connected, path, read])

  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  const hostText = state.status === 'ready' && !state.truncated ? state.content : null
  const unread = hostText === null && !(state.status === 'loading' && !state.again)
  return { state, hostText, unread, retry }
}
