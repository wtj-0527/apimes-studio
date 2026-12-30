// APIMes fork layer: results of the P2P diagnostic, kept on the phone for export.
// Categories only: never an IP address or port.
import AsyncStorage from '@react-native-async-storage/async-storage'
import type {
  P2pDiagnosticsRefusal,
  P2pSideNat
} from '../../../../src/shared/apimes/p2p/p2p-diagnostics-contract'
import { appItem } from '../../storage/app-storage-names'

const STORAGE_KEY = appItem('p2pDiagnostics.records')
const MAX_RECORDS = 300

export type P2pFailureStage =
  | 'webview'
  | 'gather'
  | 'desktop'
  | 'connect'
  | 'measure'
  | P2pDiagnosticsRefusal

export type P2pPairKind = {
  local: string
  remote: string
  family: 'v4' | 'v6' | 'unknown'
}

export type P2pDiagnosticsRecord = {
  pairingKey?: string
  directRttMs?: number
  directMBps?: number
  at: number
  trigger: 'manual' | 'foreground'
  network: string
  phoneNat: P2pSideNat | null
  desktopNat: P2pSideNat | null
  ok: boolean
  failedAt?: P2pFailureStage
  connectMs?: number
  pair?: P2pPairKind
  p2pRttMs?: number
  p2pMBps?: number
  relayRttMs?: number
  relayMBps?: number
}

export type P2pDiagnosticsSummary = {
  attempts: number
  successes: number
  ipv6Successes: number
  medianSpeedup: number | null
}

export async function loadP2pDiagnosticsRecords(): Promise<P2pDiagnosticsRecord[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter(isRecord) : []
  } catch {
    return []
  }
}

function isRecord(value: unknown): value is P2pDiagnosticsRecord {
  return (
    typeof value === 'object' &&
    value !== null &&
    'at' in value &&
    typeof value.at === 'number' &&
    'ok' in value &&
    typeof value.ok === 'boolean'
  )
}

export async function appendP2pDiagnosticsRecord(
  record: P2pDiagnosticsRecord
): Promise<P2pDiagnosticsRecord[]> {
  const records = [...(await loadP2pDiagnosticsRecords()), record].slice(-MAX_RECORDS)
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(records))
  return records
}

export async function clearP2pDiagnosticsRecords(): Promise<void> {
  await AsyncStorage.removeItem(STORAGE_KEY)
}

/** Whose network stopped a test, only where the test shows it: a NAT that takes a new port for each
 *  destination leaves the other end sending to the wrong one. */
export function p2pLimitedBy(record: P2pDiagnosticsRecord): 'phone' | 'computer' | 'both' | null {
  if (record.failedAt !== 'connect') {
    return null
  }
  const phone = record.phoneNat?.mapping === 'endpoint-dependent'
  const computer = record.desktopNat?.mapping === 'endpoint-dependent'
  return phone && computer ? 'both' : phone ? 'phone' : computer ? 'computer' : null
}

/** Success rate and the median of P2P speed over relay speed, over the runs that measured both. */
export function summarizeP2pDiagnostics(
  records: readonly P2pDiagnosticsRecord[]
): P2pDiagnosticsSummary {
  const successes = records.filter((r) => r.ok)
  const ratios = successes
    .filter((r) => r.p2pMBps !== undefined && r.relayMBps !== undefined && r.relayMBps > 0)
    .map((r) => r.p2pMBps! / r.relayMBps!)
    .sort((a, b) => a - b)
  const mid = Math.floor(ratios.length / 2)
  return {
    attempts: records.length,
    successes: successes.length,
    ipv6Successes: successes.filter((r) => r.pair?.family === 'v6').length,
    medianSpeedup:
      ratios.length === 0
        ? null
        : ratios.length % 2 === 1
          ? ratios[mid]!
          : (ratios[mid - 1]! + ratios[mid]!) / 2
  }
}
