// APIMes fork layer: the development-only P2P diagnostic. The phone and its desktop try a WebRTC
// DataChannel (public STUN, no TURN) with offer and answer carried over the existing encrypted RPC,
// so the relay never sees candidates. Nothing switches transport: it only measures.
import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const P2P_DIAGNOSTICS_OPEN_METHOD = 'p2pDiagnostics.open'
export const P2P_DIAGNOSTICS_CLOSE_METHOD = 'p2pDiagnostics.close'
export const P2P_DIAGNOSTICS_RELAY_CHUNK_METHOD = 'p2pDiagnostics.relayChunk'

/** Every P2P path asks all of these at once and goes on without the silent ones. Each sees the
 *  device's public address, so adding one is a privacy decision. */
export const P2P_DIAGNOSTICS_STUN_URLS = [
  'stun:stun.chat.bilibili.com:3478',
  'stun:stun.hitv.com:3478',
  'stun:stun.miwifi.com:3478',
  'stun:stun.qq.com:3478',
  'stun:stun.cloudflare.com:3478',
  'stun:stun.l.google.com:19302'
] as const

export const P2P_DIAGNOSTICS_GATHER_TIMEOUT_MS = 5_000
export const P2P_DIAGNOSTICS_CONNECT_TIMEOUT_MS = 8_000
/** A desktop session closes itself after this even if the phone never says so. */
export const P2P_DIAGNOSTICS_SESSION_TTL_MS = 90_000
export const P2P_DIAGNOSTICS_BULK_BYTES = 8 * 1024 * 1024
export const P2P_DIAGNOSTICS_RELAY_CHUNK_BYTES = 256 * 1024
/** The most one relay test reads, within `P2P_DIAGNOSTICS_RELAY_MS`. */
export const P2P_DIAGNOSTICS_RELAY_BYTES = P2P_DIAGNOSTICS_BULK_BYTES / 2
export const P2P_DIAGNOSTICS_RELAY_SPEED_CHUNK_BYTES = P2P_DIAGNOSTICS_RELAY_CHUNK_BYTES / 2
export const P2P_DIAGNOSTICS_RELAY_MS = 5_000
export const P2P_DIAGNOSTICS_MAX_SDP_CHARS = 64 * 1024

export const P2pDiagnosticsOpenParams = lazyZodSchema(() =>
  z.object({
    sessionId: z.string().min(8).max(64),
    download: z.literal(true).optional(),
    offerSdp: z.string().min(1).max(P2P_DIAGNOSTICS_MAX_SDP_CHARS)
  })
)

export const P2pDiagnosticsCloseParams = lazyZodSchema(() =>
  z.object({ sessionId: z.string().min(8).max(64) })
)

export const P2pDiagnosticsRelayChunkParams = lazyZodSchema(() =>
  z.object({
    length: z.number().int().positive().max(P2P_DIAGNOSTICS_RELAY_CHUNK_BYTES),
    binaryReplyId: z.number().int().min(1).max(0xffffffff).optional().catch(undefined)
  })
)

/** NAT mapping as seen from one side's own candidates; never an address. */
export type P2pNatMapping =
  | 'endpoint-independent'
  | 'endpoint-dependent'
  | 'no-stun-response'
  | 'unknown'

export type P2pCandidateCounts = {
  hostUdp: number
  srflxV4: number
  srflxV6: number
  hostV6: number
}

export type P2pSideNat = { mapping: P2pNatMapping; counts: P2pCandidateCounts }

export type P2pDiagnosticsOpenResult =
  | { ok: true; answerSdp: string; desktopNat: P2pSideNat }
  | { ok: false; reason: P2pDiagnosticsRefusal }

export type P2pDiagnosticsRefusal =
  | 'not-owner-device'
  | 'desktop-unsupported'
  | 'busy'
  | 'gather-timeout'
  | 'failed'

type ParsedCandidate = {
  type: string
  protocol: string
  family: 'v4' | 'v6' | 'mdns'
  endpoint: string
}

/** Reads one `candidate:` line; null for anything it cannot read. */
export function parseIceCandidate(line: string): ParsedCandidate | null {
  const parts = line.replace(/^a=/, '').trim().split(/\s+/)
  // candidate:<foundation> <component> <protocol> <priority> <address> <port> typ <type> ...
  if (parts.length < 8 || !parts[0]?.startsWith('candidate:') || parts[6] !== 'typ') {
    return null
  }
  const address = parts[4] ?? ''
  const family = address.endsWith('.local') ? 'mdns' : address.includes(':') ? 'v6' : 'v4'
  return {
    type: parts[7] ?? '',
    protocol: (parts[2] ?? '').toLowerCase(),
    family,
    endpoint: `${address}|${parts[5] ?? ''}`
  }
}

/**
 * Classifies NAT mapping from candidates gathered against several STUN servers at once. Each local
 * socket yields one server-reflexive candidate per distinct mapping (identical ones are merged), so
 * more distinct IPv4 mappings than local UDP sockets means the NAT maps per destination (symmetric).
 */
export function classifyNatMapping(candidateLines: readonly string[]): P2pSideNat {
  const parsed = candidateLines.map(parseIceCandidate).filter((c) => c !== null)
  const udp = parsed.filter((c) => c.protocol === 'udp')
  const distinct = (list: ParsedCandidate[]) => new Set(list.map((c) => c.endpoint)).size
  const hosts = udp.filter((c) => c.type === 'host')
  const srflx = udp.filter((c) => c.type === 'srflx')
  const counts: P2pCandidateCounts = {
    hostUdp: distinct(hosts),
    srflxV4: distinct(srflx.filter((c) => c.family === 'v4')),
    srflxV6: distinct(srflx.filter((c) => c.family === 'v6')),
    hostV6: distinct(hosts.filter((c) => c.family === 'v6'))
  }
  if (counts.srflxV4 === 0) {
    return { mapping: counts.srflxV6 > 0 ? 'unknown' : 'no-stun-response', counts }
  }
  const v4Sockets = hosts.filter((c) => c.family !== 'v6').length
  if (v4Sockets === 0) {
    return { mapping: 'unknown', counts }
  }
  return {
    mapping: counts.srflxV4 > v4Sockets ? 'endpoint-dependent' : 'endpoint-independent',
    counts
  }
}

/** Every candidate line in an SDP. */
export function sdpCandidateLines(sdp: string): string[] {
  return sdp
    .split(/\r?\n/)
    .filter((line) => line.startsWith('a=candidate:'))
    .map((line) => line.slice(2))
}

export function peerRangeFields() {
  return {
    peerRange: z
      .object({ sessionId: z.string().uuid(), id: z.number().int().positive().max(0xffffffff) })
      .optional()
  }
}
