import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import type { ConnectionState } from '../transport/connection/connection-state'
import type { MobileConnectionPath } from '../transport/connection/stable-logical-rpc-client'
import type { P2pDiagnosticsRecord } from '../diagnostics/p2p/p2p-diagnostics-records'

export type NetworkStatus =
  | 'relay'
  | 'direct'
  | 'p2p'
  | 'offline'
  | 'connecting'
  | 'reconnecting'
  | 'auth'
  | 'unknown'
  | 'empty'
  | 'loading'

export function currentPath(
  state: ConnectionState,
  path: MobileConnectionPath | 'p2p' | undefined
): NetworkStatus {
  switch (state) {
    case 'connected':
      if (path === 'lan' || path === 'tailscale') {
        return 'direct'
      }
      return path === 'relay' || path === 'p2p' ? path : 'unknown'
    case 'auth-failed':
      return 'auth'
    case 'disconnected':
      return 'offline'
    case 'reconnecting':
      return 'reconnecting'
    case 'connecting':
    case 'handshaking':
      return 'connecting'
  }
}

const priority: NetworkStatus[] = [
  'p2p',
  'relay',
  'direct',
  'reconnecting',
  'connecting',
  'unknown',
  'auth',
  'offline'
]

export function networkSummary(
  rows: readonly { id: string; status: NetworkStatus }[],
  selected: string | null,
  empty: NetworkStatus
): NetworkStatus {
  if (selected) {
    return rows.find((row) => row.id === selected)?.status ?? 'unknown'
  }
  return priority.find((status) => rows.some((row) => row.status === status)) ?? empty
}

export function pairingKey(host: { id: string; publicKeyB64: string }): string {
  return bytesToHex(sha256(JSON.stringify([host.id, host.publicKeyB64])))
}

export function latestForPair(records: readonly P2pDiagnosticsRecord[], key: string) {
  return records.findLast((record) => record.pairingKey === key)
}
