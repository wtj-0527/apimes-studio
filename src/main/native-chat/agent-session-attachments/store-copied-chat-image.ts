import { parseAgentSessionAttachmentStorePath } from './agent-session-attachment-references'
import { basename } from 'node:path'
import { AGENT_SESSION_ATTACHMENT_MAX_BYTES } from '../../../shared/agent-session/agent-session-attachments'
import { detectImageFileSignature } from '../../../shared/file-content/image-file-signature'
import { agentInlineImageMimeType } from '../../../shared/native-chat/input/composer/agent-inline-image-types'
import {
  openLocalRegularFile,
  readLocalFileBounded
} from '../../filesystem/local-file-io/local-regular-file-read'
import type { AgentSessionAttachmentStore } from './agent-session-attachment-store'

export async function storeCopiedChatImage(
  store: AgentSessionAttachmentStore,
  path: string
): Promise<string> {
  if (parseAgentSessionAttachmentStorePath(store.rootDir, path)) {
    return path
  }
  const { handle, stats } = await openLocalRegularFile(path)
  let bytes: Buffer
  try {
    bytes = await readLocalFileBounded(handle, AGENT_SESSION_ATTACHMENT_MAX_BYTES, stats.size)
  } finally {
    await handle.close()
  }
  if (detectImageFileSignature(bytes)?.mimeType !== agentInlineImageMimeType(path)) {
    throw new Error('Invalid copied image')
  }
  return store.storeFile(basename(path), bytes)
}
