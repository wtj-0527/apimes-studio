import { afterEach, describe, expect, it } from 'vitest'
import {
  MOBILE_RELAY_CLOSE_CODE,
  MOBILE_RELAY_PHONE_CLOSE_REASON
} from '../../../src/shared/remote-runtime/relay/mobile-relay-close-codes'
import { setMesUpstreamTestMode } from '../../../src/shared/branding/mes-fork-mode'
import { diagnoseConnection } from '../diagnostics/connection-diagnostics-analysis'
import { mesStudioPlanTroubleshootSections } from '../diagnostics/mes-troubleshoot-studio-plan'
import { showsRelayPlanSubscribeLink } from '../home/mes-relay-plan-subscribe'
import type { Translate } from '../i18n/mobile-i18n'
import { classifyConnection } from '../transport/connection/connection-health'
import { setStoreDistribution, storeDistributionFor } from './store-distribution'

const t: Translate = (key, fallback, values) =>
  `${key}|${fallback.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name]))}`

function relayRefusal(reachability: 'plan-required' | 'app-update-required') {
  return classifyConnection(
    {
      state: 'reconnecting',
      reconnectAttempts: 1,
      lastConnectedAt: null,
      relayHostReachability: reachability,
      hostName: 'Studio PC'
    },
    t
  )
}

function diagnosePlanRefusal() {
  return diagnoseConnection({
    endpoint: 'relay://studio',
    state: 'reconnecting',
    entries: [
      {
        id: '1',
        ts: 1,
        level: 'error',
        message: 'Relay dial failed',
        code: 'relay-dial-failed',
        path: 'relay',
        relayCloseCode: MOBILE_RELAY_CLOSE_CODE.LIMIT_EXCEEDED,
        relayPlanReason: MOBILE_RELAY_PHONE_CLOSE_REASON.STUDIO_PLAN_REQUIRED
      }
    ]
  })
}

afterEach(() => {
  setStoreDistribution(false)
  setMesUpstreamTestMode(true)
})

describe('store builds carry no purchase guidance', () => {
  it('treats iOS and the Google Play build as store builds, the sideloaded APK not', () => {
    expect(storeDistributionFor('ios', undefined)).toBe(true)
    expect(storeDistributionFor('android', '1')).toBe(true)
    expect(storeDistributionFor('android', undefined)).toBe(false)
    expect(storeDistributionFor('android', '0')).toBe(false)
  })

  it('links the subscription only in the sideloaded APK', () => {
    const verdict = relayRefusal('plan-required')
    expect(showsRelayPlanSubscribeLink(verdict, 'android')).toBe(true)
    setStoreDistribution(true)
    expect(showsRelayPlanSubscribeLink(verdict, 'android')).toBe(false)
  })

  it('drops the subscription troubleshooting in store builds', () => {
    setMesUpstreamTestMode(false)
    expect(mesStudioPlanTroubleshootSections(t).length).toBeGreaterThan(0)
    setStoreDistribution(true)
    expect(mesStudioPlanTroubleshootSections(t)).toEqual([])
  })

  it('names neither the account nor apimes.com on a Relay refusal in store builds', () => {
    setStoreDistribution(true)
    const plan = relayRefusal('plan-required')
    expect('detail' in plan && plan.detail).toBe(
      'mes.relayPlan.requiredDetailStore|On the same network you can still connect directly.'
    )
    const update = relayRefusal('app-update-required')
    expect('detail' in update && update.detail).toMatch(
      /^mes\.appAttestation\.requiredDetailStore\|/
    )
    expect('detail' in update && update.detail).not.toContain('apimes.com')

    const diagnosis = diagnosePlanRefusal()
    expect(diagnosis.likelyCause).not.toMatch(/subscription/i)
    expect(diagnosis.nextStep).toBe('Connect on the same network.')
  })

  it('keeps the account line in the sideloaded APK', () => {
    const plan = relayRefusal('plan-required')
    expect('detail' in plan && plan.detail).toMatch(/^mes\.relayPlan\.requiredDetail\|/)
    expect(diagnosePlanRefusal().nextStep).toMatch(/Studio subscription/)
  })
})
