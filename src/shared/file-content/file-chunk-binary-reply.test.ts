import { describe, expect, it } from 'vitest'
import {
  decodeFileChunkBinaryReply,
  encodeFileChunkBinaryReply,
  isFileChunkBinaryReplyKind
} from './file-chunk-binary-reply'

describe('file chunk binary reply frames', () => {
  it('round-trips the reply id and bytes, and refuses other frame kinds', () => {
    const payload = Uint8Array.from([0, 1, 2, 250, 255])
    const frame = encodeFileChunkBinaryReply(0xfffffffe, payload)
    expect(isFileChunkBinaryReplyKind(frame)).toBe(true)
    const decoded = decodeFileChunkBinaryReply(frame)
    expect(decoded?.replyId).toBe(0xfffffffe)
    expect(decoded?.payload).toEqual(payload)
    // A terminal stream frame (0x74) and a frame with reserved bits set are not file chunks.
    expect(decodeFileChunkBinaryReply(Uint8Array.from([0x74, 1, 0, 0, 1, 0, 0, 0]))).toBeNull()
    const reserved = frame.slice()
    reserved[2] = 1
    expect(decodeFileChunkBinaryReply(reserved)).toBeNull()
    expect(() => encodeFileChunkBinaryReply(0, payload)).toThrow(RangeError)
  })
})
