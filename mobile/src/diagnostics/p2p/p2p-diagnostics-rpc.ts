// APIMes fork layer: the P2P diagnostic's RPC calls to the phone's own desktop.
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import * as z from 'zod'
import {
  P2P_DIAGNOSTICS_RELAY_BYTES,
  P2P_DIAGNOSTICS_RELAY_CHUNK_BYTES,
  P2P_DIAGNOSTICS_RELAY_MS,
  P2P_DIAGNOSTICS_RELAY_SPEED_CHUNK_BYTES as SPEED_CHUNK_BYTES,
  type P2pDiagnosticsOpenResult
} from '../../../../src/shared/apimes/p2p/p2p-diagnostics-contract'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'
import type { UnvalidatedRpcRequestPort } from '../../transport/rpc/unvalidated-rpc-request-port'
import { expectFileChunkBinaryReply } from '../../transport/rpc/file-chunk-binary-inbox'
import { decodeChunkBase64 } from '../../files/media/mobile-media-chunk-bytes'
import { readChunksInWindow } from '../../files/media/mobile-media-chunk-window'
import { MOBILE_MEDIA_DOWNLOAD_WINDOW } from '../../files/media/mobile-file-media-download'

const sideNat = z.looseObject({
  mapping: z.enum(['endpoint-independent', 'endpoint-dependent', 'no-stun-response', 'unknown']),
  counts: z.looseObject({
    hostUdp: z.number(),
    srflxV4: z.number(),
    srflxV6: z.number(),
    hostV6: z.number()
  })
})

const openRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'p2p-diagnostics.open',
    method: 'p2pDiagnostics.open',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'p2p-open',
      z.union([
        z.looseObject({ ok: z.literal(true), answerSdp: z.string(), desktopNat: sideNat }),
        z.looseObject({
          ok: z.literal(false),
          reason: z.enum([
            'not-owner-device',
            'desktop-unsupported',
            'busy',
            'gather-timeout',
            'failed'
          ])
        })
      ])
    )
  })
)

const closeRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'p2p-diagnostics.close',
    method: 'p2pDiagnostics.close',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'p2p-close',
      z.looseObject({ ok: z.boolean(), peerRanges: z.boolean().optional() })
    )
  })
)

const relayChunkRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'p2p-diagnostics.relay-chunk',
    method: 'p2pDiagnostics.relayChunk',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'p2p-relay-chunk',
      z.looseObject({
        contentBase64: z.string().optional(),
        binaryReplyId: z.number().int().optional(),
        bytesRead: z.number().int().min(0).max(P2P_DIAGNOSTICS_RELAY_CHUNK_BYTES)
      })
    )
  })
)

const OPTIONS = { failWhenDisconnected: true, timeoutMs: 30_000 }

export async function openP2pDiagnostics(
  client: UnvalidatedRpcRequestPort,
  sessionId: string,
  offerSdp: string,
  download?: true
): Promise<P2pDiagnosticsOpenResult> {
  return openRead.interpret(
    await openRead.request(client, { sessionId, offerSdp, download }, OPTIONS)
  )
}

export async function supportsPeerRanges(client: UnvalidatedRpcRequestPort, sessionId: string) {
  const result = closeRead.interpret(await closeRead.request(client, { sessionId }, OPTIONS))
  return result.ok && result.peerRanges === true
}
export async function closeP2pDiagnostics(
  client: UnvalidatedRpcRequestPort,
  sessionId: string
): Promise<void> {
  await closeRead.request(client, { sessionId }, OPTIONS).catch(() => {})
}

async function readRelayChunk(
  client: UnvalidatedRpcRequestPort,
  length: number,
  signal: AbortSignal,
  binaryTimeoutMs = 5_000
): Promise<Uint8Array> {
  const slot = expectFileChunkBinaryReply()
  try {
    const reply = relayChunkRead.interpret(
      await relayChunkRead.request(
        client,
        { length, binaryReplyId: slot.replyId },
        { ...OPTIONS, signal }
      )
    )
    return reply.contentBase64 !== undefined
      ? decodeChunkBase64(reply.contentBase64)
      : await slot.take(binaryTimeoutMs, signal)
  } finally {
    slot.release()
  }
}

const SPEED_WINDOW = 12
export const RELAY_SPEED_TEST_MS = 40_000

async function medianRoundTrip(
  client: UnvalidatedRpcRequestPort,
  signal: AbortSignal,
  binaryTimeoutMs?: number
) {
  const rtts: number[] = []
  for (let n = 0; n < 5; n++) {
    const sent = Date.now()
    await readRelayChunk(client, 1, signal, binaryTimeoutMs)
    rtts.push(Date.now() - sent)
  }
  return rtts.sort((a, b) => a - b)[2]!
}

/** Round trip and MB/s of a relay link, over 4 MB or five seconds, whichever ends first. */
export async function measureRelaySpeed(
  client: Pick<RpcClient, 'sendRequest' | 'onStateChange'>,
  signal: AbortSignal,
  onRead: (bytes: number) => void = () => {}
): Promise<{ rttMs: number; mbps: number }> {
  const disconnected = new AbortController()
  const unsubscribe = client.onStateChange((state) => {
    if (state !== 'connected') {
      disconnected.abort()
    }
  })
  try {
    const connected = AbortSignal.any([signal, disconnected.signal])
    const rttMs = await medianRoundTrip(client, connected, RELAY_SPEED_TEST_MS)
    onRead(0)
    return await measureThroughput(client, connected, rttMs, onRead)
  } finally {
    unsubscribe()
  }
}

async function measureThroughput(
  client: UnvalidatedRpcRequestPort,
  signal: AbortSignal,
  rttMs: number,
  onRead: (bytes: number) => void
) {
  const started = Date.now()
  const limit = new AbortController()
  const reading = AbortSignal.any([signal, limit.signal])
  let asked = 0
  let read = 0
  let last = started
  const pull = async (): Promise<void> => {
    while (asked < P2P_DIAGNOSTICS_RELAY_BYTES && !reading.aborted) {
      asked += SPEED_CHUNK_BYTES
      const bytes = await readRelayChunk(client, SPEED_CHUNK_BYTES, reading, RELAY_SPEED_TEST_MS)
      if (reading.aborted) {
        return
      }
      if (!bytes.length) {
        throw new Error('Empty relay chunk')
      }
      read += bytes.length
      last = Date.now()
      onRead(read)
      const elapsed = last - started
      if (elapsed >= P2P_DIAGNOSTICS_RELAY_MS) {
        limit.abort()
      } else if (read === bytes.length) {
        // Two reads keep a slow link busy after the initial three probes.
        if (elapsed - rttMs >= P2P_DIAGNOSTICS_RELAY_MS / SPEED_WINDOW) {
          return
        }
        // Expand only when a full window fits in the sample at the observed rate.
        await Promise.all(Array.from({ length: SPEED_WINDOW - 2 }, () => pull()))
        return
      }
    }
  }
  const end = setTimeout(() => {
    if (read) {
      limit.abort()
    }
  }, P2P_DIAGNOSTICS_RELAY_MS)
  try {
    await Promise.all([pull(), pull(), pull()])
  } catch (error) {
    if (!limit.signal.aborted) {
      throw error
    }
  } finally {
    clearTimeout(end)
    limit.abort()
  }
  if (signal.aborted) {
    throw new Error('Relay speed test interrupted')
  }
  if (!read) {
    throw new Error('relay speed test read nothing')
  }
  // The first answer's trip is latency, which is shown on its own.
  return { rttMs, mbps: read / 1e6 / (Math.max(last - started - rttMs, 1) / 1000) }
}

/** Median round trip of a tiny relay read, then throughput of `bytes` read the way files are. */
export async function measureRelay(
  client: UnvalidatedRpcRequestPort,
  bytes: number,
  signal: AbortSignal
): Promise<{ rttMs: number; mbps: number }> {
  const rttMs = await medianRoundTrip(client, signal)
  const started = Date.now()
  await readChunksInWindow({
    size: bytes,
    signal,
    chunkBytes: P2P_DIAGNOSTICS_RELAY_CHUNK_BYTES,
    window: MOBILE_MEDIA_DOWNLOAD_WINDOW,
    readChunk: (_offset, length) => readRelayChunk(client, length, signal),
    onBytes: () => {}
  })
  return { rttMs, mbps: bytes / 1048576 / ((Date.now() - started) / 1000) }
}

const sessionRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'p2p-diagnostics.sessionV1',
    method: 'p2pDiagnostics.sessionV1',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'p2p-session',
      z.object({ answer: z.string().min(1).max(65536).nullable() })
    )
  })
)
export async function openPeerSession(
  client: UnvalidatedRpcRequestPort,
  sessionId: string,
  offerSdp: string
) {
  return sessionRead.interpret(await sessionRead.request(client, { sessionId, offerSdp }, OPTIONS))
    .answer
}
