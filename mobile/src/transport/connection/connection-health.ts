import { isTailscaleEndpoint } from '../../../../src/shared/remote-runtime/remote-runtime-tailscale-hint'
import type { Translate } from '../../i18n/mobile-i18n'
import type { RelayHostReachability } from '../relay/relay-host-reachability'
import type { MobileConnectionPath } from './stable-logical-rpc-client'
import type { ConnectionState } from './connection-state'

// Absorb brief wake/network failures before warning; keep unreachable aligned with the retry loop’s GIVE_UP_AFTER_ATTEMPTS.
// After a prior success, stale time distinguishes a changed/unreachable host from a transient drop.
const WARNING_ATTEMPTS = 3
const UNREACHABLE_ATTEMPTS = 12
const STALE_SINCE_LAST_CONNECT_MS = 60_000

/** A redial still inside the attempts the UI calls connecting, before it warns the host is unreachable. */
export function isEarlyConnectRetry(
  state: ConnectionState,
  readReconnectAttempts: () => number
): boolean {
  return state === 'reconnecting' && readReconnectAttempts() < WARNING_ATTEMPTS
}

// Relay verdicts describe the desktop directly; Tailscale advice would misdiagnose offline/signed-out hosts.
// A link-local endpoint (169.254/16, fe80::/10, or 169.254/16 mapped into IPv6) is never dialed, so only re-pairing refreshes its
// Relay access. A literal-prefix check: the full shared parser costs the web bundle's size budget.
export function isUndialableLinkLocal(endpoint: string | null | undefined): boolean {
  return /\/\/(169\.254\.|\[(fe[89ab]|::ffff:(169\.254\.|a9fe:)))/i.test(endpoint ?? '')
}

export function relayHostCopy(t: Translate): Record<
  Exclude<RelayHostReachability, 'connecting' | 'credential-refused'>,
  {
    kind: 'warning' | 'unreachable'
    label: (host: string) => string
    /** What a status line says instead: a few words, without the computer's name. */
    short?: string
    detail: string
  }
> {
  return {
    'signed-out': {
      kind: 'unreachable',
      label: () => t('connection.connectionHealth.desktopSignedOut', 'Computer signed out'),
      detail: t('connection.connectionHealth.signInOnDesktop', 'Sign in to APIMes on that computer')
    },
    'host-offline': {
      kind: 'unreachable',
      label: (host) =>
        t('connection.connectionHealth.hostOffline', '{{host}} is offline', { host }),
      short: t('bots.list.offline', 'Offline'),
      detail: t('connection.connectionHealth.openOnDesktop', 'Open APIMes on that computer')
    },
    // APIMes fork layer: APIMes subscription refusals. No build (iOS, Google Play or the sideloaded
    // APK) says anything about the account, a subscription or where to buy it (王总 12-10).
    'plan-required': {
      kind: 'unreachable',
      label: (host) =>
        t('apimes.relayPlan.requiredLabel', 'Relay isn’t available for {{host}}', { host }),
      short: t('apimes.relayPlan.requiredShort', 'Relay unavailable'),
      detail: t(
        'apimes.relayPlan.requiredDetail',
        'On the same network you can still connect directly.'
      )
    },
    'host-unresponsive': {
      kind: 'unreachable',
      label: () => t('connection.connectionHealth.connectFailed', "Can't connect"),
      detail: t(
        'worktree.hostWorkspaceListStates.checkHost',
        'Check that your computer is awake and APIMes is running'
      )
    },
    'daily-limit': {
      kind: 'unreachable',
      label: () => t('apimes.relayPlan.dailyLimitLabel', 'Today’s Relay traffic is used up'),
      detail: t(
        'apimes.relayPlan.dailyLimitDetail',
        'Relay is back tomorrow. On the same network you can still connect directly.'
      )
    },
    // APIMes fork layer: APIMes admits only the official app through Relay (App Attest / key attestation).
    'app-update-required': {
      kind: 'unreachable',
      label: () => t('apimes.appAttestation.requiredLabel', 'Update APIMes to use Relay'),
      detail: t(
        'apimes.appAttestation.updateDetail',
        'On the same network you can still connect directly.'
      )
    },
    'app-check-temporary': {
      kind: 'unreachable',
      label: () =>
        t(
          'apimes.appAttestation.temporary',
          'App verification couldn’t finish. Try again shortly.'
        ),
      short: t('apimes.appAttestation.temporaryShort', 'App check didn’t finish'),
      detail: t(
        'apimes.appAttestation.temporaryDetail',
        'If this keeps happening, report the issue with the connection log.'
      )
    },
    'app-check-offline': {
      kind: 'unreachable',
      label: () =>
        t(
          'apimes.appAttestation.offline',
          'Couldn’t reach the app verification server. Try again.'
        ),
      short: t('apimes.appAttestation.offlineShort', 'Can’t reach the app check'),
      detail: t(
        'apimes.appAttestation.offlineDetail',
        'Check your internet connection and try again.'
      )
    },
    'app-check-rejected': {
      kind: 'unreachable',
      label: () =>
        t(
          'apimes.appAttestation.rejected',
          'This phone failed the official app check. Please report the issue.'
        ),
      short: t('apimes.appAttestation.rejectedShort', 'App check failed'),
      detail: t(
        'apimes.appAttestation.rejectedDetail',
        'Include the connection log in your report.'
      )
    },
    // Cell reachability failure says nothing about desktop health, so keep it amber.
    unreachable: {
      kind: 'warning',
      label: () => t('connection.connectionHealth.relayUnreachable', "Can't reach Relay"),
      detail: t('connection.connectionHealth.checkConnection', 'Check your connection')
    }
  }
}

export function needsPairingLabel(t: Translate): string {
  return t('diagnostics.connectionDiagnosticsView.status.authFailed', 'Needs pairing again')
}

/** The Relay evidence a verdict came from, so callers can tell a desktop that is off from one Relay cannot vouch for. */
export type RelayHostVerdict = Exclude<RelayHostReachability, 'connecting'>

export type ConnectionVerdict =
  | { kind: 'normal'; label: string; dialing?: boolean }
  | { kind: 'warning'; label: string; hint?: string; detail?: string; relay?: RelayHostVerdict }
  | {
      kind: 'unreachable'
      label: string
      reason: 'never-connected' | 'stale'
      hint?: string
      // A second line the row renders under the label; the label alone must still stand.
      detail?: string
      relay?: RelayHostVerdict
    }
  | { kind: 'auth-failed'; label: string }

export function connectedLabel(t: Translate) {
  return t('connection.connectionHealth.connected', 'Connected')
}

// Recompute staleness against now; lastConnectedAt itself is a fixed timestamp.
export function classifyConnection(
  args: {
    state: ConnectionState
    reconnectAttempts: number
    lastConnectedAt: number | null
    // A pinned endpoint enables Tailscale-specific hints.
    endpoint?: string | null
    pendingPath?: MobileConnectionPath | null
    // Credential refusal needs re-pairing and outranks connecting state.
    pairingRejected?: boolean
    // Explicit relay evidence outranks retry-count inference; connecting means no verdict yet.
    relayTrialEndsAt?: number | null
    relayHostReachability?: RelayHostReachability
    nowMs?: number
  },
  t: Translate
): ConnectionVerdict {
  const { state, reconnectAttempts, lastConnectedAt } = args
  const now = args.nowMs ?? Date.now()
  const hint = isTailscaleEndpoint(args.endpoint)
    ? t('connection.connectionHealth.tailscaleHint', 'check Tailscale')
    : undefined
  const staleReason = lastConnectedAt == null ? 'never-connected' : 'stale'

  const reachability = args.relayHostReachability ?? 'connecting'

  // An unrecognized pairing needs re-pairing, not more retries.
  if (state === 'auth-failed' || (args.pairingRejected && state !== 'connected')) {
    return {
      kind: 'auth-failed',
      label: needsPairingLabel(t)
    }
  }

  if (state === 'connected') {
    return {
      kind: 'normal',
      label: connectedLabel(t)
    }
  }

  // Revoked pairing outranks sign-in advice; explicit relay verdicts must survive a cleared pending path.
  if (reachability === 'credential-refused') {
    return {
      kind: 'unreachable',
      label: needsPairingLabel(t),
      reason: staleReason,
      relay: reachability
    }
  }
  if (reachability !== 'connecting') {
    const trialEnded = args.relayTrialEndsAt && reachability === 'plan-required'
    const copy = relayHostCopy(t)[reachability]
    const label = copy.short ?? copy.label('')
    return copy.kind === 'warning'
      ? { kind: 'warning', label, detail: copy.detail, relay: reachability }
      : {
          kind: 'unreachable',
          label,
          reason: staleReason,
          detail: trialEnded
            ? t(
                'apimes.relayPlan.trialEnded',
                'Your Relay free trial has ended. You can still connect directly on the same network. See your computer for details.'
              )
            : copy.detail,
          relay: reachability
        }
  }

  // A stale pending path can outlive its retry timer; narrate relay only during dialing or recorded retry progress.
  if (args.pendingPath === 'relay' && (state !== 'disconnected' || reconnectAttempts > 0)) {
    if (reconnectAttempts >= UNREACHABLE_ATTEMPTS) {
      if (lastConnectedAt == null) {
        return {
          kind: 'unreachable',
          label: t('connection.connectionHealth.relayConnectFailed', "Can't connect via Relay"),
          reason: 'never-connected'
        }
      }
      if (now - lastConnectedAt >= STALE_SINCE_LAST_CONNECT_MS) {
        return {
          kind: 'unreachable',
          label: t('connection.connectionHealth.relayConnectFailed', "Can't connect via Relay"),
          reason: 'stale'
        }
      }
    }
    return {
      kind: 'normal',
      label: t('connection.connectionHealth.connectingViaRelay', 'Connecting via Relay…'),
      dialing: true
    }
  }

  if (state === 'disconnected') {
    return {
      kind: 'normal',
      label: t('connection.connectionHealth.disconnected', 'Disconnected')
    }
  }

  // Apply escalation through every redial state so failures cannot revert to Connecting during each attempt.
  if (reconnectAttempts >= UNREACHABLE_ATTEMPTS) {
    if (lastConnectedAt == null) {
      return {
        kind: 'unreachable',
        label: t('connection.connectionHealth.desktopUnreachable', "Can't reach desktop"),
        reason: 'never-connected',
        hint
      }
    }
    if (now - lastConnectedAt >= STALE_SINCE_LAST_CONNECT_MS) {
      return {
        kind: 'unreachable',
        label: t('connection.connectionHealth.desktopUnreachable', "Can't reach desktop"),
        reason: 'stale',
        hint
      }
    }
  }

  if (reconnectAttempts >= WARNING_ATTEMPTS) {
    return {
      kind: 'warning',
      label: t('connection.connectionHealth.connectFailed', "Can't connect"),
      hint
    }
  }

  return {
    kind: 'normal',
    label:
      state === 'reconnecting'
        ? t('connection.connectionHealth.reconnecting', 'Reconnecting…')
        : t('connection.connectionHealth.connecting', 'Connecting…'),
    dialing: true
  }
}

// Retries the user should hear about; auth-failed has its own re-pair remedy.
export function isConnectionOutage(
  verdict: ConnectionVerdict
): verdict is Extract<ConnectionVerdict, { kind: 'warning' | 'unreachable' }> {
  return verdict.kind === 'warning' || verdict.kind === 'unreachable'
}

/** Pairing again is the way back: the computer, or Relay by its own word, refuses this phone. */
export function isPairingGone(verdict: ConnectionVerdict): boolean {
  return (
    verdict.kind === 'auth-failed' || ('relay' in verdict && verdict.relay === 'credential-refused')
  )
}

export function isConnectionDialing(verdict: ConnectionVerdict): boolean {
  return verdict.kind === 'normal' && verdict.dialing === true
}

/** The computer is only off, which is no problem to colour or explain in passing. */
export function isComputerOff(verdict: ConnectionVerdict | undefined): boolean {
  return verdict?.kind === 'unreachable' && verdict.relay === 'host-offline'
}

/** The label where the computer's name is already beside it. */
export function verdictLabelBesideName(verdict: ConnectionVerdict, t: Translate): string {
  return isComputerOff(verdict)
    ? t('agents.sections.offline', 'Offline')
    : verdictDisplayLabel(verdict, t)
}

export function verdictDisplayLabel(verdict: ConnectionVerdict, t: Translate): string {
  if (isConnectionOutage(verdict) && verdict.hint) {
    return t('connection.connectionHealth.labelWithHint', '{{label}} — {{hint}}', {
      label: verdict.label,
      hint: verdict.hint
    })
  }
  return verdict.label
}
