// The picture and length a video or image on another computer shows before anyone presses it.
import { useEffect, useState, type RefObject } from 'react'
import {
  chatFileEnvironmentId,
  hostOffersChatFiles,
  readChatFileCoverFrom
} from '@/runtime/files/chat-files/chat-file-client'
import { setWithLRU } from '@/lib/editor/view-state/editor-view-state-cache'
import { CHAT_FILE_COVER_CAPABILITY } from '#shared/chat-files/chat-file-capabilities'
import { nativeChatAttachmentPreviewKind } from '#shared/native-chat/attachments/native-chat-attachment-preview-kind'
import type { ChatFileCover } from '#shared/chat-files/chat-file-cover'
import { PrioritySemaphore } from '#shared/concurrency/priority-semaphore'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import { observeTranscriptVisibility } from '../images/native-chat-image-visibility'
import { botFileSize } from './bot-file-download-store'

const COVER_MAX_EDGE = 640
const reads = new PrioritySemaphore(2)
/** An image this small is read itself instead. */
const ORIGINAL_IMAGE_MAX_BYTES = 512 * 1024

/** `readOriginal`: an image to show as it is, for it is small or its computer makes no covers. */
export type KnownChatFileCover = ChatFileCover & { readOriginal?: true }

const covers = new Map<string, KnownChatFileCover>()

/** Null until it is known. A file on this computer needs none: it is read itself. */
export function useChatFileCover(
  ref: RefObject<HTMLElement | null>,
  path: string,
  target: RuntimeClientTarget,
  revision: number,
  /** False for anything but a file of this chat. */
  stored = true
): KnownChatFileCover | null {
  const environmentId = chatFileEnvironmentId(target)
  const key = JSON.stringify([environmentId, path, revision])
  const [near, setNear] = useState(false)
  const [loaded, setLoaded] = useState<{ key: string; cover: KnownChatFileCover } | null>(null)
  const known = loaded?.key === key ? loaded.cover : (covers.get(key) ?? null)
  const wanted = stored && environmentId !== null && known === null
  useEffect(() => {
    const element = ref.current
    return wanted && element ? observeTranscriptVisibility(element, setNear) : undefined
  }, [ref, wanted])
  useEffect(() => {
    if (!wanted || !near) {
      return
    }
    const controller = new AbortController()
    void loadCover(key, path, target, revision, controller.signal).then(
      (cover) => !controller.signal.aborted && setLoaded({ key, cover }),
      // Its host is away; the tile stays plain and asks again when it next comes near.
      () => {}
    )
    return () => controller.abort()
  }, [key, near, path, revision, target, wanted])
  return known
}

/** One that scrolls past while it waits its turn is never asked for. */
async function loadCover(
  key: string,
  path: string,
  target: RuntimeClientTarget,
  revision: number,
  signal: AbortSignal
): Promise<KnownChatFileCover> {
  const release = await reads.acquire(0, signal)
  try {
    const cover = await askForCover(path, target, revision)
    setWithLRU(covers, key, cover)
    return cover
  } finally {
    release()
  }
}

async function askForCover(
  path: string,
  target: RuntimeClientTarget,
  revision: number
): Promise<KnownChatFileCover> {
  if (!(await hostOffersChatFiles(target, CHAT_FILE_COVER_CAPABILITY))) {
    return { readOriginal: true }
  }
  if (nativeChatAttachmentPreviewKind(path) === 'image') {
    const size = await botFileSize(path, target, revision)
    if (size !== null && size <= ORIGINAL_IMAGE_MAX_BYTES) {
      return { readOriginal: true }
    }
  }
  return readChatFileCoverFrom(target, path, COVER_MAX_EDGE)
}

export function chatFileCoverSrc(known: KnownChatFileCover | null): string | undefined {
  const cover = known?.cover
  return cover && `data:${cover.mimeType};base64,${cover.contentBase64}`
}
