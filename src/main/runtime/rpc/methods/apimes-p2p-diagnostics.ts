import { phoneStats } from '../../../apimes/p2p/phone-stats'
// APIMes fork layer: the development-only P2P diagnostic's desktop methods. Only the owner's own
// phone may open one: a delegated or shared phone would learn this machine's public address.
import { refillingAllowance } from '../mobile/refilling-allowance'
import { openPeer, peerAccessSignal } from '../mobile/peer-session'
import { randomBytes } from 'node:crypto'
import { defineMethod, type RpcContext } from '../core'
import {
  P2P_DIAGNOSTICS_CLOSE_METHOD,
  P2P_DIAGNOSTICS_OPEN_METHOD,
  P2P_DIAGNOSTICS_RELAY_BYTES,
  P2P_DIAGNOSTICS_RELAY_SPEED_CHUNK_BYTES,
  P2P_DIAGNOSTICS_RELAY_CHUNK_METHOD,
  P2pDiagnosticsCloseParams,
  P2pDiagnosticsOpenParams,
  P2pDiagnosticsRelayChunkParams,
  type P2pDiagnosticsOpenResult
} from '../../../../shared/apimes/p2p/p2p-diagnostics-contract'
import { replyFileChunk } from './files/file-chunk-binary-reply-sender'
import { loadP2pDiagnosticsPort } from '../../../apimes/p2p/p2p-diagnostics-port'

// Ten tests at once, then one every 30 seconds: a test reads 4 MB over the relay.
const CHUNKS_PER_TEST = P2P_DIAGNOSTICS_RELAY_BYTES / P2P_DIAGNOSTICS_RELAY_SPEED_CHUNK_BYTES
const relayChunks = refillingAllowance(10 * CHUNKS_PER_TEST, 30_000 / CHUNKS_PER_TEST)

/** The phone paired with this desktop directly: not relayed through another, not a teammate. */
export function ownerPhoneId(
  ctx: Pick<RpcContext, 'clientKind' | 'pairedDeviceId' | 'pairedDeviceParentId'>
): string | null {
  return ctx.clientKind === 'mobile' && ctx.pairedDeviceId && ctx.pairedDeviceParentId === undefined
    ? ctx.pairedDeviceId
    : null
}

export const APIMES_P2P_DIAGNOSTICS_METHODS = [
  defineMethod({
    name: 'p2pDiagnostics.sessionV1',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: P2pDiagnosticsOpenParams,
    handler: async ({ offerSdp }, ctx) => {
      const id = ownerPhoneId(ctx)
      if (!id || !ctx.connectionId) {
        return { answer: null }
      }
      return { answer: await openPeer(id, ctx.connectionId, offerSdp) }
    }
  }),
  defineMethod({
    name: P2P_DIAGNOSTICS_OPEN_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: P2pDiagnosticsOpenParams,
    handler: async ({ sessionId, offerSdp, download }, ctx): Promise<P2pDiagnosticsOpenResult> => {
      const deviceId = ownerPhoneId(ctx)
      if (!deviceId) {
        return { ok: false, reason: 'not-owner-device' }
      }
      if (!download) {
        const port = await loadP2pDiagnosticsPort()
        return port
          ? port.open(deviceId, sessionId, offerSdp)
          : { ok: false, reason: 'desktop-unsupported' }
      }
      if (!ctx.connectionId) {
        return { ok: false, reason: 'not-owner-device' }
      }
      const attempt = phoneStats.start('download', ctx.connectionId)
      try {
        const signal = peerAccessSignal()
        if (signal.aborted) {
          attempt.end()
          return { ok: false, reason: 'failed' }
        }
        const port = await loadP2pDiagnosticsPort()
        if (signal.aborted) {
          attempt.end()
          return { ok: false, reason: 'failed' }
        }
        if (!port) {
          attempt.end('unsupported')
          return { ok: false, reason: 'desktop-unsupported' }
        }
        const result = await port.open(
          deviceId,
          sessionId,
          offerSdp,
          ctx.connectionId,
          signal,
          attempt
        )
        if (!result.ok) {
          attempt.end(
            result.reason === 'desktop-unsupported'
              ? 'unsupported'
              : result.reason === 'busy'
                ? 'busy'
                : result.reason === 'gather-timeout'
                  ? 'gather_timeout'
                  : 'other'
          )
        }
        return result
      } catch (error) {
        attempt.end('other')
        throw error
      }
    }
  }),
  defineMethod({
    name: P2P_DIAGNOSTICS_CLOSE_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: P2pDiagnosticsCloseParams,
    handler: async ({ sessionId }, ctx) => {
      const deviceId = ownerPhoneId(ctx)
      if (deviceId) {
        const port = await loadP2pDiagnosticsPort()
        port?.close(deviceId, sessionId)
        if (port?.send && ctx.connectionId) {
          return { ok: true, peerRanges: true }
        }
      }
      return { ok: true }
    }
  }),
  // Random bytes the phone reads over the relay, so the same test compares both paths.
  defineMethod({
    name: P2P_DIAGNOSTICS_RELAY_CHUNK_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: P2pDiagnosticsRelayChunkParams,
    handler: async ({ length, binaryReplyId }, { sendBinary, ...ctx }) => {
      if (length > 1 && !relayChunks.take(ownerPhoneId(ctx) ?? '')) {
        throw new Error('busy')
      }
      return replyFileChunk(
        { contentBase64: randomBytes(length).toString('base64'), bytesRead: length, eof: false },
        binaryReplyId,
        sendBinary,
        P2P_DIAGNOSTICS_RELAY_CHUNK_METHOD
      )
    }
  })
]
