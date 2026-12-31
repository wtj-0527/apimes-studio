import type { AttachmentTextRead } from '../../../../src/shared/attachment-text/attachment-text-source'
import { AGENT_SESSION_ATTACHMENT_MAX_BYTES } from '../../../../src/shared/agent-session/agent-session-attachments'
import { AttachmentOverSizeLimitError } from '../../../../src/shared/agent-session/agent-session-attachment-paged-read'
import type { FileSharer } from '../../platform/file-sharing/file-sharer-contract'

export function savedMediaReader(
  local: FileSharer['readSavedMedia'],
  remote: AttachmentTextRead,
  connected: () => boolean,
  fromCache: boolean
) {
  let cached = fromCache
  const read: AttachmentTextRead = async (request, signal) => {
    signal?.throwIfAborted()
    if (local && (cached || !request.expectedSnapshot)) {
      const chunk = await local(request.path, request.offset, request.length)
      signal?.throwIfAborted()
      if (chunk) {
        cached = true
        return chunk
      }
      if (cached) {
        throw new Error('Attachment changed while it was loading.')
      }
    }
    if (!connected()) {
      throw new Error(
        'Unable to read this attachment. Reconnect and try again. The file may have been removed or changed.'
      )
    }
    const reply = await remote(request, signal)
    if (
      !request.download &&
      reply &&
      typeof reply === 'object' &&
      'size' in reply &&
      typeof reply.size === 'number' &&
      reply.size > AGENT_SESSION_ATTACHMENT_MAX_BYTES
    ) {
      throw new AttachmentOverSizeLimitError()
    }
    return reply
  }
  return { read, fromCache: () => cached }
}
