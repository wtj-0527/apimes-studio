import { afterEach, expect, it, vi } from 'vitest'
import { P2pDiagnosticsRelayChunkParams } from '../../../../src/shared/apimes/p2p/p2p-diagnostics-contract'
import { encodeFileChunkBinaryReply } from '../../../../src/shared/file-content/file-chunk-binary-reply'
import { acceptFileChunkBinaryReply } from '../../transport/rpc/file-chunk-binary-inbox'
import { measureRelaySpeed } from './p2p-diagnostics-rpc'

afterEach(() => {
  vi.useRealTimers()
})

function line(rate: number) {
  vi.useFakeTimers()
  const controller = new AbortController()
  setTimeout(() => controller.abort(), 40_000)
  let available = 0
  let requested = 0
  let disconnect = () => {}
  const client: Parameters<typeof measureRelaySpeed>[0] = {
    onStateChange(listener) {
      disconnect = () => listener('disconnected')
      return () => {}
    },
    async sendRequest(_, params) {
      const { length, binaryReplyId } = P2pDiagnosticsRelayChunkParams.parse(params)
      if (!binaryReplyId) {
        throw new Error('Expected binary reply')
      }
      if (length > 1) {
        requested += length
      }
      if (rate || length === 1) {
        const transferMs = length === 1 ? 0 : (length * 1000) / (rate * 2 ** 20)
        available = Math.max(available, Date.now() + 100) + transferMs
        setTimeout(
          () =>
            acceptFileChunkBinaryReply(
              encodeFileChunkBinaryReply(binaryReplyId, new Uint8Array(length))
            ),
          Math.round(available - Date.now())
        )
      }
      return { id: '1', ok: true, result: { bytesRead: length, binaryReplyId } }
    }
  }
  const result = measureRelaySpeed(client, controller.signal).catch((error: unknown) => error)
  return { result, controller, disconnect, requested: () => requested }
}

it.each([0.04, 0.1, 0.3, 2, 0.0125])(
  'measures %s MiB/s over serialized binary frames',
  async (rate) => {
    const test = line(rate)
    await vi.advanceTimersByTimeAsync(40_000)
    expect(await test.result).toMatchObject({
      rttMs: 100,
      mbps: expect.closeTo(rate * 1.048576, 2)
    })
    expect(test.requested()).toBeLessThanOrEqual(4 * 2 ** 20)
    if (rate === 0.04) {
      expect(test.requested()).toBeLessThanOrEqual(3 * 128 * 1024)
    }
  }
)

it('fails without payload', async () => {
  const test = line(0)
  await vi.advanceTimersByTimeAsync(40_000)
  expect(await test.result).toBeInstanceOf(Error)
})

it('rejects cancellation after progress', async () => {
  const test = line(0.1)
  await vi.advanceTimersByTimeAsync(2200)
  test.controller.abort()
  expect(await test.result).toBeInstanceOf(Error)
})

it('rejects disconnect while waiting for binary frames after progress', async () => {
  const test = line(0.1)
  await vi.advanceTimersByTimeAsync(2200)
  test.disconnect()
  expect(await test.result).toBeInstanceOf(Error)
})
