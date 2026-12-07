import { describe, expect, it } from 'vitest'
import { RelayOuterError } from '../../../../src/shared/remote-runtime/relay/client/relay-e2ee-link'
import {
  MOBILE_RELAY_CLOSE_CODE,
  MOBILE_RELAY_PHONE_CLOSE_REASON
} from '../../../../src/shared/remote-runtime/relay/mobile-relay-close-codes'
import { classifyConnection } from '../connection/connection-health'
import { LogicalClientConnectionPath } from '../connection/logical-client-connection-path'
import { BridgeConnectionSnapshotSchema } from '../../mobile-web-shell/bridge/protocol/bridge-connection-snapshot'
import { logRelayDialFailure } from '../../diagnostics/connection/mobile-relay-diagnostic-log'
import { showsRelayPlanSubscribeLink } from '../../home/mes-relay-plan-subscribe'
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

  it('says what happened on every platform, and links the subscription only on Android', () => {
    const verdict = classifyConnection(
      {
        state: 'reconnecting',
        reconnectAttempts: 1,
        lastConnectedAt: null,
        relayHostReachability: 'plan-required',
        hostName: 'Studio PC'
      },
      t
    )
    expect(verdict).toMatchObject({ kind: 'unreachable', relay: 'plan-required' })
    expect(verdict.label).toBe('mes.relayPlan.requiredLabel|Relay isn’t available for Studio PC')
    expect('detail' in verdict && verdict.detail).toMatch(/^mes\.relayPlan\.requiredDetail\|/)
    expect(showsRelayPlanSubscribeLink(verdict, 'android')).toBe(true)
    expect(showsRelayPlanSubscribeLink(verdict, 'ios')).toBe(false)

    const daily = classifyConnection(
      {
        state: 'reconnecting',
        reconnectAttempts: 1,
        lastConnectedAt: null,
        relayHostReachability: 'daily-limit'
      },
      t
    )
    expect(daily.label).toBe('mes.relayPlan.dailyLimitLabel|Today’s Relay traffic is used up')
    // Only buying a subscription lifts plan-required; the daily cap and phone limit are not sold here.
    expect(showsRelayPlanSubscribeLink(daily, 'android')).toBe(false)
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
