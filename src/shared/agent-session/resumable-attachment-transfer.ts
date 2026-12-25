import {
  CHAT_UPLOAD_LIMITS,
  base64DecodedByteLength,
  type AgentSessionAttachmentUploadCommitResult as Stored,
  type AgentSessionAttachmentUploadStartResult as Slot
} from './agent-session-attachments'

export type Transfer = {
  size: number
  resume: boolean
  read: (offset: number, size: number) => Promise<string>
  start: () => Promise<Slot>
  append: (uploadId: string, offset: number, contentBase64: string) => Promise<number>
  commit: (uploadId: string) => Promise<Stored>
  abort: (uploadId: string) => Promise<unknown>
  progress: (bytes: number, restarted: boolean) => void
  paused?: () => boolean
  cancelled: () => boolean
  previous?: number
}

export async function transferFile(source: Transfer) {
  if (
    source.size > (source.resume ? CHAT_UPLOAD_LIMITS.fileBytes : CHAT_UPLOAD_LIMITS.legacyBytes)
  ) {
    throw new Error(source.resume ? 'size' : 'legacy')
  }
  const slot = await source.start()
  const { uploadId } = slot
  if (slot.committed) {
    if (slot.committed.byteLength !== source.size) {
      throw new Error('length')
    }
    return slot.committed
  }
  let offset = slot.receivedBytes ?? 0
  const restarted = offset === 0 && (source.previous ?? 0) > 0
  source.progress(offset, restarted)
  try {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > source.size) {
      throw new Error('offset')
    }
    while (offset < source.size || !source.size) {
      if (source.cancelled()) {
        throw new Error('cancel')
      }
      if (source.paused?.()) {
        throw new Error('paused')
      }
      // A single 96 KiB slice leaves room below the relay's high-water mark for interactive RPCs.
      const size = Math.min(96 * 1024, source.size - offset)
      const content = size ? await source.read(offset, size) : ''
      if (base64DecodedByteLength(content) !== size) {
        throw new Error('length')
      }
      if (source.cancelled()) {
        throw new Error('cancel')
      }
      const confirmed = await source.append(uploadId, offset, content)
      if (confirmed !== offset + size) {
        throw new Error('length')
      }
      offset = confirmed
      source.progress(offset, restarted)
      if (offset === source.size) {
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    if (source.cancelled()) {
      throw new Error('cancel')
    }
    const stored = await source.commit(uploadId)
    if (stored.byteLength !== source.size) {
      throw new Error('length')
    }
    return stored
  } catch (error) {
    if (source.cancelled() || !source.resume) {
      await source.abort(uploadId).catch(() => undefined)
    }
    throw error
  }
}
