import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import type { P2pDiagnosticsRecord } from '../diagnostics/p2p/p2p-diagnostics-records'

export { currentPath, type NetworkStatus } from '../transport/connection/connection-route-status'
import type { NetworkStatus } from '../transport/connection/connection-route-status'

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
