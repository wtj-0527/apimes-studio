import { describe, expect, it } from 'vitest'
import { RelayOuterError } from '../../../../src/shared/remote-runtime/relay/client/relay-e2ee-link'
import {
  MOBILE_RELAY_CLOSE_CODE,
  MOBILE_RELAY_PHONE_CLOSE_REASON
} from '../../../../src/shared/remote-runtime/relay/mobile-relay-close-codes'
import { classifyConnection, isPairingGone } from '../connection/connection-health'
import { LogicalClientConnectionPath } from '../connection/logical-client-connection-path'
import { BridgeConnectionSnapshotSchema } from '../../mobile-web-shell/bridge/protocol/bridge-connection-snapshot'
import { logRelayDialFailure } from '../../diagnostics/connection/mobile-relay-diagnostic-log'
import { relayHostReachabilityForCloseCode, relayPlanReasonOf } from './relay-host-reachability'
import { RelayHostReachabilityLatch } from './relay-host-reachability-latch'
import type { Translate } from '../../i18n/mobile-i18n'

const LIMIT = MOBILE_RELAY_CLOSE_CODE.LIMIT_EXCEEDED
const t: Translate = (key, fallback, values) =>
  `${key}|${fallback.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name]))}`

function planClose(reason: string): RelayOuterError {
  return new RelayOuterError(LIMIT, false, reason)
}

describe('APIMes Studio subscription verdicts on the phone', () => {
  it('maps the relay 4429 reasons, and nothing else, to subscription verdicts', () => {
    expect(
      relayHostReachabilityForCloseCode(
        LIMIT,
        false,
        MOBILE_RELAY_PHONE_CLOSE_REASON.STUDIO_PLAN_REQUIRED
      )
    ).toBe('plan-required')
    expect(
      relayHostReachabilityForCloseCode(
        LIMIT,
        false,
        MOBILE_RELAY_PHONE_CLOSE_REASON.RELAY_DAILY_LIMIT
      )
    ).toBe('daily-limit')
    // The paired-phone limit is refused at pairing (relay credential install), never on a close.
    expect(relayHostReachabilityForCloseCode(LIMIT, false, 'too-many-phones')).toBe('connecting')
    // A plain rate limit, an unknown reason, or a known reason on another code stays a retry.
    expect(relayHostReachabilityForCloseCode(LIMIT, false)).toBe('connecting')
    expect(relayHostReachabilityForCloseCode(LIMIT, false, 'toString')).toBe('connecting')
    expect(
      relayHostReachabilityForCloseCode(
        MOBILE_RELAY_CLOSE_CODE.DRAINING,
        false,
        MOBILE_RELAY_PHONE_CLOSE_REASON.STUDIO_PLAN_REQUIRED
      )
    ).toBe('connecting')
    expect(relayPlanReasonOf(LIMIT, 'relay-daily-limit')).toBe('relay-daily-limit')
    expect(relayPlanReasonOf(LIMIT, 'other')).toBe('')
  })

  it('publishes a subscription refusal at once, without a streak, and a connection clears it', () => {
    const latch = new RelayHostReachabilityLatch()
    const seen: string[] = []
    latch.reportTo((next) => seen.push(next))
    latch.record(planClose(MOBILE_RELAY_PHONE_CLOSE_REASON.STUDIO_PLAN_REQUIRED))
    expect(latch.current()).toBe('plan-required')
    latch.record(planClose(MOBILE_RELAY_PHONE_CLOSE_REASON.RELAY_DAILY_LIMIT))
    expect(latch.current()).toBe('daily-limit')
    latch.clear()
    expect(seen).toEqual(['connecting', 'plan-required', 'daily-limit', 'connecting'])
  })

  it('holds the verdict steady so retries under it do not re-project Home', () => {
    const path = new LogicalClientConnectionPath(() => false)
    path.setRelayHostReachability('daily-limit')
    expect(path.holdsSteadyVerdict()).toBe(true)
  })

  it('offers a computer paired by code a way to renew its Relay access, and one opened by sign-in a new request', () => {
    const refused = {
      state: 'reconnecting' as const,
      reconnectAttempts: 1,
      lastConnectedAt: 1,
      hostName: 'Studio',
      relayHostReachability: 'credential-refused' as const
    }
    const byCode = classifyConnection(refused, t)
    expect(byCode).toMatchObject({
      label: expect.stringMatching(/relayAccessRefused/),
      detail: expect.stringMatching(/relayAccessRefreshDetail/)
    })
    expect(isPairingGone(byCode)).toBe(false)
    const bySignIn = classifyConnection({ ...refused, openedBySignIn: true }, t)
    expect(JSON.stringify(bySignIn)).not.toMatch(/relayAccess|rePair/)
    expect(isPairingGone(bySignIn)).toBe(true)
  })

  it('requires a plan refusal before interpreting a cached trial as ended', () => {
    const base = {
      state: 'reconnecting' as const,
      reconnectAttempts: 1,
      lastConnectedAt: null,
      nowMs: 5000
    }
    const offline = { ...base, relayHostReachability: 'host-offline' as const }
    expect(classifyConnection({ ...offline, relayTrialEndsAt: 1 }, t)).toEqual(
      classifyConnection(offline, t)
    )
    const denied = { ...base, relayHostReachability: 'plan-required' as const }
    expect(classifyConnection({ ...denied, relayTrialEndsAt: 1 }, t)).not.toEqual(
      classifyConnection(denied, t)
    )
  })

  it('carries the verdict to the page shell and the reason into diagnostics', () => {
    const snapshot = BridgeConnectionSnapshotSchema.parse({
      state: 'reconnecting',
      reconnectAttempt: 1,
      lastConnectedAt: null,
      lastInboundAt: null,
      generation: 1,
      relayHostReachability: 'daily-limit'
    })
    expect(snapshot.relayHostReachability).toBe('daily-limit')

    const logged: unknown[] = []
    logRelayDialFailure(
      (_message, _detail, evidence) => logged.push(evidence),
      planClose(MOBILE_RELAY_PHONE_CLOSE_REASON.RELAY_DAILY_LIMIT)
    )
    expect(logged).toEqual([
      expect.objectContaining({ relayCloseCode: LIMIT, relayPlanReason: 'relay-daily-limit' })
    ])
  })
})
