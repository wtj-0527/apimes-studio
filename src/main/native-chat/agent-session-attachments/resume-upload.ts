import type { InFlightUpload, UploadRequest } from './agent-session-attachment-in-flight-upload'
import type { ChunkedUploadRegistry } from './chunked-upload-registry'
import { sanitizeAgentSessionAttachmentName } from '../../../shared/agent-session/agent-session-attachments'
export function reuseUpload(uploads: ChunkedUploadRegistry<InFlightUpload>, args: UploadRequest) {
  if (args.resume && args.pasteId) {
    const existing = uploads.findIdle(
      (u) =>
        u.pasteId === args.pasteId &&
        u.sessionId === args.sessionId &&
        u.callerKey === args.callerKey
    )
    if (existing instanceof Promise) {
      return existing
    }
    if (existing) {
      const [uploadId, u] = existing
      if (
        u.name !== sanitizeAgentSessionAttachmentName(args.name) ||
        u.expectedLength !== args.byteLength
      ) {
        throw new Error('The attachment changed during upload')
      }
      return { uploadId, receivedBytes: u.receivedLength }
    }
  } else if (args.pasteId) {
    // The prior commit may still be renaming its file when the phone reconnects.
    const releasing = uploads.retireMatching(
      (u) =>
        u.pasteId === args.pasteId &&
        u.callerKey === args.callerKey &&
        u.sessionId === args.sessionId
    )
    return releasing
  }
  return undefined
}
