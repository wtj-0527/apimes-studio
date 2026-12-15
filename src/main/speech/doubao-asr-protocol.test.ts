import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  decodeDoubaoServerMessage,
  DOUBAO_ASR_URL,
  doubaoAsrUrl,
  doubaoHandshakeHeaders,
  encodeDoubaoAudioRequest,
  encodeDoubaoFullClientRequest
} from './doubao-asr-protocol'
import {
  encodeDoubaoServerError,
  encodeDoubaoServerResponse
} from './doubao-asr-protocol.test-fixture'

describe('doubao asr protocol', () => {
  it('authenticates with the new-console key only', () => {
    expect(doubaoHandshakeHeaders('key-123', 'volc.seedasr.sauc.duration', 'req-1')).toEqual({
      'X-Api-Key': 'key-123',
      'X-Api-Resource-Id': 'volc.seedasr.sauc.duration',
      'X-Api-Request-Id': 'req-1',
      'X-Api-Sequence': '-1'
    })
  })

  it('only lets a loopback URL replace the Volcengine endpoint', () => {
    expect(doubaoAsrUrl(undefined)).toBe(DOUBAO_ASR_URL)
    expect(doubaoAsrUrl('ws://127.0.0.1:9000/asr')).toBe('ws://127.0.0.1:9000/asr')
    expect(doubaoAsrUrl('wss://evil.example/asr')).toBe(DOUBAO_ASR_URL)
    expect(doubaoAsrUrl('ws://127.0.0.1.evil.example/asr')).toBe(DOUBAO_ASR_URL)
    expect(doubaoAsrUrl('http://localhost/asr')).toBe(DOUBAO_ASR_URL)
  })

  it('frames a gzipped JSON full client request', () => {
    const frame = encodeDoubaoFullClientRequest({ request: { model_name: 'bigmodel' } })
    expect([...frame.subarray(0, 4)]).toEqual([0x11, 0x10, 0x11, 0x00])
    const size = frame.readUInt32BE(4)
    expect(frame.length).toBe(8 + size)
    expect(JSON.parse(gunzipSync(frame.subarray(8)).toString('utf8'))).toEqual({
      request: { model_name: 'bigmodel' }
    })
  })

  it('frames raw audio and marks the last packet', () => {
    const pcm = Buffer.from([1, 2, 3, 4])
    const middle = encodeDoubaoAudioRequest(pcm, false)
    const last = encodeDoubaoAudioRequest(pcm, true)
    expect([...middle.subarray(0, 4)]).toEqual([0x11, 0x20, 0x01, 0x00])
    expect([...last.subarray(0, 4)]).toEqual([0x11, 0x22, 0x01, 0x00])
    expect(gunzipSync(last.subarray(8))).toEqual(pcm)
  })

  it('decodes server responses with utterances and the final sequence', () => {
    const utterances = [
      { text: '你好。', definite: true },
      { text: '世界', definite: false }
    ]
    expect(
      decodeDoubaoServerMessage(encodeDoubaoServerResponse(3, { text: '你好。世界', utterances }))
    ).toEqual({
      type: 'response',
      sequence: 3,
      last: false,
      text: '你好。世界',
      utterances
    })
    expect(
      decodeDoubaoServerMessage(encodeDoubaoServerResponse(-4, { text: 'done' }))
    ).toMatchObject({
      sequence: -4,
      last: true,
      text: 'done',
      utterances: []
    })
  })

  it('decodes error frames and rejects truncated ones', () => {
    expect(decodeDoubaoServerMessage(encodeDoubaoServerError(45000001, 'invalid params'))).toEqual({
      type: 'error',
      code: 45000001,
      message: 'invalid params'
    })
    const truncated = encodeDoubaoServerResponse(1, { text: 'x' }).subarray(0, 14)
    expect(() => decodeDoubaoServerMessage(truncated)).toThrow('truncated')
  })
})
