import { promisify } from 'node:util'
import { gunzip as gunzipCallback } from 'node:zlib'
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

const gunzip = promisify(gunzipCallback)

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

  it('frames a gzipped JSON full client request', async () => {
    const frame = await encodeDoubaoFullClientRequest({ request: { model_name: 'bigmodel' } })
    expect([...frame.subarray(0, 4)]).toEqual([0x11, 0x10, 0x11, 0x00])
    const size = frame.readUInt32BE(4)
    expect(frame.length).toBe(8 + size)
    expect(JSON.parse((await gunzip(frame.subarray(8))).toString('utf8'))).toEqual({
      request: { model_name: 'bigmodel' }
    })
  })

  it('frames raw audio and marks the last packet', async () => {
    const pcm = Buffer.from([1, 2, 3, 4])
    const middle = await encodeDoubaoAudioRequest(pcm, false)
    const last = await encodeDoubaoAudioRequest(pcm, true)
    expect([...middle.subarray(0, 4)]).toEqual([0x11, 0x20, 0x01, 0x00])
    expect([...last.subarray(0, 4)]).toEqual([0x11, 0x22, 0x01, 0x00])
    expect(await gunzip(last.subarray(8))).toEqual(pcm)
  })

  it('decodes server responses with utterances and the final sequence', async () => {
    const utterances = [
      { text: '你好。', definite: true },
      { text: '世界', definite: false }
    ]
    expect(
      await decodeDoubaoServerMessage(
        await encodeDoubaoServerResponse(3, { text: '你好。世界', utterances })
      )
    ).toEqual({
      type: 'response',
      sequence: 3,
      last: false,
      text: '你好。世界',
      utterances
    })
    expect(
      await decodeDoubaoServerMessage(await encodeDoubaoServerResponse(-4, { text: 'done' }))
    ).toMatchObject({
      sequence: -4,
      last: true,
      text: 'done',
      utterances: []
    })
  })

  it('decodes error frames and rejects truncated ones', async () => {
    expect(
      await decodeDoubaoServerMessage(encodeDoubaoServerError(45000001, 'invalid params'))
    ).toEqual({
      type: 'error',
      code: 45000001,
      message: 'invalid params'
    })
    const truncated = (await encodeDoubaoServerResponse(1, { text: 'x' })).subarray(0, 14)
    await expect(decodeDoubaoServerMessage(truncated)).rejects.toThrow('truncated')
  })
})
