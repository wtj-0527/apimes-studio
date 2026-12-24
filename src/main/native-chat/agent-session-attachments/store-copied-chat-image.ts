import { basename, extname } from 'node:path'
import { AGENT_SESSION_ATTACHMENT_MAX_BYTES } from '../../../shared/agent-session/agent-session-attachments'
import { detectImageFileSignature } from '../../../shared/file-content/image-file-signature'
import {
  agentInlineImageMimeType,
  type ChatImageCopyResult
} from '../../../shared/native-chat/input/composer/agent-inline-image-types'
import {
  FileTooLargeError,
  openLocalRegularFile,
  readImageFileSignature,
  readLocalFileBounded
} from '../../filesystem/local-file-io/local-regular-file-read'
import { parseAgentSessionAttachmentStorePath } from './agent-session-attachment-references'
import type { AgentSessionAttachmentStore } from './agent-session-attachment-store'

export async function storeCopiedChatImage(
  store: AgentSessionAttachmentStore | null,
  path: string
): Promise<ChatImageCopyResult> {
  const { handle, stats } = await openLocalRegularFile(path)
  const mime = agentInlineImageMimeType(path)
  let bytes: Buffer
  try {
    if (stats.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES) {
      return { reason: 'over-limit' }
    }
    if (!store || parseAgentSessionAttachmentStorePath(store.rootDir, path)) {
      const signature = await readImageFileSignature(handle)
      if (!signature) {
        return { reason: 'invalid-image' }
      }
      if (!store || signature.mimeType === mime) {
        return path
      }
    }
    bytes = await readLocalFileBounded(handle, AGENT_SESSION_ATTACHMENT_MAX_BYTES, stats.size)
  } catch (error) {
    if (error instanceof FileTooLargeError) {
      return { reason: 'over-limit' }
    }
    throw error
  } finally {
    await handle.close()
  }
  const signature = detectImageFileSignature(bytes)
  if (!signature) {
    return { reason: 'invalid-image' }
  }
  const name =
    signature.mimeType === mime
      ? basename(path)
      : `${basename(path, extname(path))}.${signature.extension}`
  // A failed store write leaves a readable source that the agent can still use.
  return store.storeFile(name, bytes).catch(() => path)
}
