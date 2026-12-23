import { isUndialableLinkLocal } from '../transport/connection/connection-health'
import {
  relayHostReachabilityForCloseCode,
  type RelayHostReachabilityFromCloseCode
} from '../transport/relay/relay-host-reachability'
import type { Translate } from '../i18n/mobile-i18n'
import type { ConnectionLogEntry } from './connection/connection-log-types'

// Include the relay close code in the longer copy users paste into bug reports.
const RELAY_DIAL_ADVICE: Record<
  RelayHostReachabilityFromCloseCode,
  { likelyCause: (code: number, t: Translate) => string; nextStep: (t: Translate) => string }
> = {
  'host-offline': {
    likelyCause: (code, t) =>
      t(
        'diagnostics.analysis.relayHostOffline',
        'Relay answered, but the desktop is not connected to it (close code {{code}}, host offline).',
        { code }
      ),
    nextStep: (t) =>
      t(
        'diagnostics.analysis.relayHostOfflineNextStep',
        'Check the desktop is awake, APIMes is running, and it is signed in to APIMes Cloud.'
      )
  },
  'credential-refused': {
    likelyCause: (code, t) =>
      t(
        'diagnostics.analysis.relayCredentialRefused',
        'Relay refused this device’s relay credential (close code {{code}}).',
        { code }
      ),
    nextStep: (t) =>
      t(
        'diagnostics.analysis.relayCredentialRefusedNextStep',
        "Connect once on the desktop's network to refresh Relay access, or re-pair."
      )
  },
  'plan-required': {
    // Every build names no subscription or purchase (王总 12-10).
    likelyCause: (code) => `Relay refused the desktop’s account (close code ${code}).`,
    nextStep: () => 'Connect on the same network.'
  },
  'daily-limit': {
    likelyCause: (code) =>
      `The desktop’s account used up today’s Relay traffic (close code ${code}).`,
    nextStep: () => 'Connect on the same network; Relay is back tomorrow.'
  },
  'app-update-required': {
    likelyCause: (code) =>
      `Relay admits only the official APIMes app, and this one could not prove it is (close code ${code}).`,
    nextStep: () => 'Update to the latest APIMes, or connect on the same network.'
  },
  unreachable: {
    likelyCause: (code, t) =>
      t(
        'diagnostics.analysis.relayUnreachable',
        'The phone could not reach the Relay cell (transport close {{code}}).',
        { code }
      ),
    nextStep: (t) =>
      t(
        'diagnostics.analysis.relayUnreachableNextStep',
        'Check this phone’s network connection; Relay recovery retries automatically.'
      )
  },
  connecting: {
    likelyCause: (code, t) =>
      t(
        'diagnostics.analysis.relayDialClosedRetry',
        'Relay closed the dial with code {{code}}; recovery will retry.',
        { code }
      ),
    nextStep: (t) =>
      t(
        'diagnostics.analysis.relayDialClosedNextStep',
        'Keep APIMes open while Relay recovery retries.'
      )
  }
}

// A link-local host is never dialed directly, so only re-pairing can refresh its Relay access.
export function refusedCredentialNextStep(endpoint: string, t: Translate): string {
  return isUndialableLinkLocal(endpoint)
    ? t('diagnostics.analysis.repairPhone', 'Re-pair this phone.')
    : RELAY_DIAL_ADVICE['credential-refused'].nextStep(t)
}

// The relay code names desktop state; a direct timeout may only mean the phone is off LAN. Neither cause is reportable as a relay fault.
export function relayDialFailure(
  failure: ConnectionLogEntry | undefined,
  endpoint: string,
  t: Translate
): { likelyCause: string; nextStep: string; reportability: 'none' } | null {
  if (failure?.code !== 'relay-dial-failed') {
    return null
  }
  const code = failure.relayCloseCode
  if (code == null) {
    return {
      likelyCause: t(
        'diagnostics.analysis.relayDialBeforeCell',
        'The Relay dial failed before the cell answered.'
      ),
      nextStep: RELAY_DIAL_ADVICE.unreachable.nextStep(t),
      reportability: 'none'
    }
  }
  const reachability = relayHostReachabilityForCloseCode(
    code,
    failure.relayCredentialRejected === true
  )
  const advice = RELAY_DIAL_ADVICE[reachability]
  const nextStep =
    reachability === 'credential-refused'
      ? refusedCredentialNextStep(endpoint, t)
      : advice.nextStep(t)
  return { likelyCause: advice.likelyCause(code, t), nextStep, reportability: 'none' }
}
