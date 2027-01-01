import { useCallback, useEffect, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { startMedia } from '../../../../../../src/shared/media-playback/media-playback-guard'
import { filePreviewForPath } from '../../../../../../src/shared/file-preview/file-preview-kind'
import { AttachmentOverSizeLimitError } from '../../../../../../src/shared/agent-session/agent-session-attachment-paged-read'
import { formatAttachmentPreviewError } from '../../../../files/attachments/attachment-preview-error'
import {
  TEXT_ATTACHMENT_HOST_UPDATE_ERROR,
  useMobileChatAttachmentReader
} from '../../../../files/attachments/mobile-chat-attachment-read'
import { useMobileChatAttachmentDownload } from '../../../../files/attachments/use-mobile-chat-attachment-download'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { useClientState } from '../../../../query/host-mutation'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'

/** A recording or video played where it sits in the chat. Nothing of it is read until it is pressed. */
export function useInlineMedia({
  client,
  path,
  kind,
  onProblem
}: {
  client: RpcClient
  path: string
  kind: 'audio' | 'video'
  /** Why it can't play here. Must be stable. */
  onProblem: (reason: string) => void
}) {
  const t = useMobileTranslation()
  const mimeType =
    filePreviewForPath(path)?.mimeType ?? (kind === 'audio' ? 'audio/mpeg' : 'video/mp4')
  const clientState = useClientState(client)
  const read = useMobileChatAttachmentReader(client, clientState)
  const mediaRef = useRef<HTMLMediaElement | null>(null)
  const [pressed, setPressed] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const onBlocked = useCallback(() => setBlocked(true), [])
  const { state, downloadInFull } = useMobileChatAttachmentDownload({
    read,
    ready: clientState === 'connected',
    path,
    kind,
    mimeType,
    wanted: pressed
  })
  const error = state.status === 'error' ? state.error : null
  useEffect(() => {
    if (error !== null) {
      onProblem(
        error instanceof AttachmentOverSizeLimitError
          ? kind === 'video'
            ? t(
                'chat.botFile.videoTooLarge',
                'This video is too large to play here. Download it to watch.'
              )
            : t(
                'chat.botFile.audioTooLarge',
                'This recording is too large to play here. Download it to listen.'
              )
          : error instanceof Error && error.message === TEXT_ATTACHMENT_HOST_UPDATE_ERROR
            ? t(
                'chat.attachmentPreview.hostUpdateFeature',
                'Attachment previews need a newer version.'
              )
            : error instanceof Error
              ? formatAttachmentPreviewError(error.message, t)
              : t('files.fileMediaPreview.loadFailed', 'Unable to load media')
      )
    }
  }, [error, kind, onProblem, t])
  // A hidden chat stays mounted, and coming back to it must not start the sound again.
  useFocusEffect(
    useCallback(
      () => () => {
        mediaRef.current?.pause()
        setPressed(false)
        setBlocked(false)
      },
      []
    )
  )
  const ready = pressed && state.status === 'ready' ? state : null
  return {
    mediaRef,
    pressed,
    ready,
    waiting: pressed && !ready,
    /** The whole file is being read, for it can't play in parts. */
    percent:
      state.status === 'loading' && state.total > 0 && state.bytes > 0
        ? Math.floor((state.bytes * 100) / state.total)
        : null,
    /** What to say where the phone refused to start it. */
    blocked: blocked
      ? t('chat.botFile.playBlocked', 'Your phone didn’t start it. Tap Play again.')
      : null,
    onBlocked,
    onPlayingChange: (playing: boolean) => {
      if (playing) {
        setBlocked(false)
      }
    },
    press: () => {
      setPressed(true)
      setBlocked(false)
      const media = mediaRef.current
      if (ready && media) {
        startMedia(media, onBlocked)
      } else {
        // Phones only let a press start sound: this lets the player start once it has something to play.
        media?.load()
      }
    },
    playback: {
      uri: ready?.uri,
      stream: ready?.stream,
      autoPlay: pressed,
      mimeType,
      onStreamFallback: downloadInFull
    }
  }
}
