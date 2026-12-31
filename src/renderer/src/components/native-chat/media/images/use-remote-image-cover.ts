import type { RefObject } from 'react'
import { chatFileEnvironmentId } from '@/runtime/files/chat-files/chat-file-client'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { isChatAttachmentStorePath } from '#shared/native-chat/attachments/native-chat-text-attachment-references'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import { chatFileCoverSrc, useChatFileCover } from '../files/use-chat-file-cover'
import { useChatFileEdit } from '../files/versions/chat-file-edits'
import type { ImageRef } from './transcript-image-source'

const LOCAL: RuntimeClientTarget = { kind: 'local' }

/** What a tile shows of a chat's image: `original` reads the file, as one on this computer always
 *  is. A large one elsewhere shows its host's small picture (`src`), or `none` when it has none. */
export function useRemoteImageCover(
  ref: RefObject<HTMLElement | null>,
  block: ImageRef,
  context: RuntimeFileOperationArgs | null | undefined
): { show: 'original' | 'waiting' | 'none' } | { show: 'cover'; src: string } {
  const path = block.path ?? ''
  const target = context?.target ?? LOCAL
  const stored =
    Boolean(context) &&
    !context?.connectionId &&
    !block.url?.trim() &&
    isChatAttachmentStorePath(path) &&
    chatFileEnvironmentId(target) !== null
  const revision = useChatFileEdit(path)?.revision ?? 0
  const known = useChatFileCover(ref, path, target, revision, stored)
  if (!stored || known?.readOriginal) {
    return { show: 'original' }
  }
  const src = chatFileCoverSrc(known)
  return src ? { show: 'cover', src } : { show: known ? 'none' : 'waiting' }
}
