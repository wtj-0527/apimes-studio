import {
  decodeFileChunkBinaryReply,
  isFileChunkBinaryReplyKind
} from '../../../../src/shared/file-content/file-chunk-binary-reply'

type Expected = {
  bytes: Uint8Array | null
  wake: (() => void) | null
}

// Only ids a download is waiting on are kept, so a stray or late frame never accumulates.
const expected = new Map<number, Expected>()
let nextReplyId = 1 + Math.floor(Math.random() * 0x7fffffff)

export type FileChunkBinaryReplySlot = {
  replyId: number
  /** The frame's bytes, waiting up to timeoutMs if the JSON reply overtook it. */
  take(timeoutMs: number, signal: AbortSignal): Promise<Uint8Array>
  release(): void
}

export function expectFileChunkBinaryReply(): FileChunkBinaryReplySlot {
  const replyId = nextReplyId
  nextReplyId = nextReplyId >= 0xffffffff ? 1 : nextReplyId + 1
  const entry: Expected = { bytes: null, wake: null }
  expected.set(replyId, entry)
  const release = () => {
    if (expected.get(replyId) === entry) {
      expected.delete(replyId)
    }
  }
  return {
    replyId,
    release,
    take: (timeoutMs, signal) =>
      new Promise<Uint8Array>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | null = null
        const settle = () => {
          if (timer !== null) {
            clearTimeout(timer)
          }
          signal.removeEventListener('abort', settle)
          entry.wake = null
          release()
          if (entry.bytes) {
            resolve(entry.bytes)
          } else {
            reject(new Error('File chunk bytes never arrived'))
          }
        }
        if (entry.bytes || signal.aborted) {
          settle()
          return
        }
        entry.wake = settle
        timer = setTimeout(settle, timeoutMs)
        signal.addEventListener('abort', settle, { once: true })
      })
  }
}

/** True when the frame is a file chunk (consumed, even if nobody waits for it). */
export function acceptFileChunkBinaryReply(frame: Uint8Array): boolean {
  if (!isFileChunkBinaryReplyKind(frame)) {
    return false
  }
  const decoded = decodeFileChunkBinaryReply(frame)
  const entry = decoded ? expected.get(decoded.replyId) : undefined
  if (decoded && entry && entry.bytes === null) {
    // A copy: the decrypted frame's buffer is not ours to keep.
    entry.bytes = decoded.payload.slice()
    entry.wake?.()
  }
  return true
}
