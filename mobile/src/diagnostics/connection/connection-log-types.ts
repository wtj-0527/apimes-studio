import type { RelayOriginKind } from '../../../../src/shared/remote-runtime/relay/client/relay-origin-kind'
export type ConnectionLogLevel = 'info' | 'success' | 'warn' | 'error'

export type MobileConnectionDiagnosticPath = 'lan' | 'tailscale' | 'relay' | 'p2p'

export const connectionDiagnosticCodes = [
  'native-render-failed',
  'js-thread-stalled',
  'client-session-started',
  'direct-adopted',
  'app-resumed',
  'network-changed',
  'suspended-dial',
  'connect-timeout',
  'handshake-timeout',
  'authentication-rejected',
  'socket-closed',
  'liveness-timeout',
  'retry-scheduled',
  'relay-dial-failed',
  'relay-session-failed',
  'relay-connected',
  'direct-connected',
  'relay-credential-unavailable',
  'relay-hedge-fired',
  'relay-hedge-aborted',
  'host-open-failed',
  'pairing-read-failed',
  'p2p-started',
  'p2p-connected',
  'p2p-failed',
  // OTA web shell lifecycle; diagnostics only, never read as connection failures.
  'web-shell-flow',
  'web-shell-page',
  'web-shell-stalled',
  'web-shell-bridge'
] as const
export type ConnectionDiagnosticCode = (typeof connectionDiagnosticCodes)[number]

export type ConnectionLogEntry = {
  id: string
  ts: number
  level: ConnectionLogLevel
  message: string
  detail?: string
  code?: ConnectionDiagnosticCode
  verificationProbe?: boolean
  path?: MobileConnectionDiagnosticPath
  // Carry the relay close code separately so diagnostics need not parse detail.
  relayCloseCode?: number
  /** Which kind of relay origin closed (edge, GCE cell, front door, director); never a URL. */
  relayOriginKind?: RelayOriginKind
  relayCredentialRejected?: boolean
  /** APIMes fork layer: the APIMes Studio subscription reason on a 4429 close; only known reasons. */
  relayPlanReason?: string
  // Identical repeats fold into one entry: ts is the last sighting, firstTs the first.
  repeatCount?: number
  firstTs?: number
}

export type ConnectionLogSink = (entry: ConnectionLogEntry) => void

export type ConnectionLogEmitter = (
  level: ConnectionLogLevel,
  message: string,
  detail?: string,
  evidence?: Pick<ConnectionLogEntry, 'code' | 'path'>
) => void
