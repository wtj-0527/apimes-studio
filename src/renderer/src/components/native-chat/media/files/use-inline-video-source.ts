import { useEffect, useState } from 'react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { userNamedFileAccess } from '@/lib/files/access/local-file-access'
import { chatFileEnvironmentId } from '@/runtime/files/chat-files/chat-file-client'
import { captureRuntimeEnvironmentRequestRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { probeAttachmentSize } from '../../../../../../shared/attachment-text/download-progress'
import { createChatAttachmentReader } from '../text/native-chat-text-attachment-read'
import { formatAttachmentPreviewError } from '../text/native-chat-text-attachment-error'
import { loadStoredAttachment } from './stored-attachment-load'

/** Why a chat video can't play: its bytes can't be read (`detail` says why when known), or its format can't be. */
export type InlineVideoProblem = { kind: 'unreadable'; detail?: string } | { kind: 'unsupported' }

type LoadProgress = { bytes: number; total: number }

/** A URL the main process serves by byte range, so nothing is read before the player asks for it. */
async function streamedVideoUrl(
  path: string,
  target: RuntimeClientTarget
): Promise<string | undefined> {
  if (target.kind === 'environment') {
    const { environmentId } = target
    const granted = await window.api.fs.grantRuntimeFilePreview({
      environmentId,
      attachmentPath: path,
      expectedEnvironmentPairingRevision: captureRuntimeEnvironmentRequestRevision(environmentId)
    })
    return granted?.mediaUrl
  }
  // Callers pass attachment-store paths only, never a path a message wrote.
  const read = await window.api.fs.readFile({
    filePath: path,
    access: userNamedFileAccess(),
    rangePreview: true
  })
  return read.mediaUrl
}

/** What stopped the video, asked of its host: a player error doesn't tell a missing file from a bad one. */
export async function diagnoseInlineVideo(
  path: string,
  target: RuntimeClientTarget
): Promise<InlineVideoProblem> {
  try {
    await probeAttachmentSize(createChatAttachmentReader(target), path)
    return { kind: 'unsupported' }
  } catch (error) {
    return unreadable(error, target)
  }
}

function unreadable(error: unknown, target: RuntimeClientTarget): InlineVideoProblem {
  return {
    kind: 'unreadable',
    ...(target.kind === 'environment' && error instanceof Error && error.message
      ? { detail: formatAttachmentPreviewError(error.message) }
      : {})
  }
}

/** The player's URL. A browser can't stream from a paired computer, so there it loads whole. */
export function useInlineVideoSource({
  path,
  target,
  kind,
  wanted,
  onProblem
}: {
  path: string
  target: RuntimeClientTarget
  kind: 'audio' | 'video'
  /** Pressed; a file on another computer isn't read before. */
  wanted: boolean
  onProblem: (problem: InlineVideoProblem) => void
}): { src: string | null; progress: LoadProgress | null } {
  const [src, setSrc] = useState<string | null>(null)
  const [progress, setProgress] = useState<LoadProgress | null>(null)
  const whole = isWebClientLocation()
  const load = wanted || chatFileEnvironmentId(target) === null
  useEffect(() => {
    if (!load) {
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    let blobUrl: string | null = null
    const read = whole
      ? loadStoredAttachment(path, kind, target, signal, (bytes, total) => {
          if (!signal.aborted) {
            setProgress({ bytes, total })
          }
        }).then(({ mediaUrl }) => (blobUrl = mediaUrl))
      : streamedVideoUrl(path, target)
    void read.then(
      (url) => {
        if (signal.aborted) {
          if (blobUrl) {
            URL.revokeObjectURL(blobUrl)
          }
        } else if (url) {
          setSrc(url)
        } else {
          onProblem({ kind: 'unreadable' })
        }
      },
      (error: unknown) => !signal.aborted && onProblem(unreadable(error, target))
    )
    return () => {
      controller.abort()
      setSrc(null)
      setProgress(null)
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl)
      }
    }
  }, [kind, load, onProblem, path, target, whole])
  return { src, progress }
}
