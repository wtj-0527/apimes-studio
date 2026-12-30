import { parseIceCandidate, sdpCandidateLines } from './p2p-diagnostics-contract'

/** The best address one side offered: a category, never the address. */
export type OfferedReach = 'public' | 'public6' | 'local' | 'none'

export function offeredReach(sdp: string): OfferedReach {
  const found = sdpCandidateLines(sdp).map(parseIceCandidate)
  const mapped = found.filter((c) => c?.type === 'srflx' && c.protocol === 'udp')
  if (mapped.some((c) => c?.family === 'v4')) {
    return 'public'
  }
  return mapped.length > 0 ? 'public6' : found.some((c) => c !== null) ? 'local' : 'none'
}
