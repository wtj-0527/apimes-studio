import { describe, expect, it } from 'vitest'
import { connectedStudioPlan, showRelayPlan, studioPlanStatus } from './studio-plan-status'

const expiresAt = Date.UTC(2027, 0, 20)
const paid = { expiresAt, trialDays: 14 }

describe('Studio plan status', () => {
  it('crosses the paid warning and expiry boundaries without another capability update', () => {
    expect(studioPlanStatus(paid, Date.UTC(2027, 0, 13) - 1)?.warn).toBe(false)
    expect(studioPlanStatus(paid, Date.UTC(2027, 0, 13))).toMatchObject({
      warn: true,
      expired: false
    })
    expect(studioPlanStatus(paid, expiresAt)).toMatchObject({ warn: true, expired: true })
  })
  it('keeps the shorter trial window and relay entitlement gate', () => {
    const trial = { ...paid, trial: true }
    expect(studioPlanStatus(trial, Date.UTC(2027, 0, 17) - 1)?.warn).toBe(false)
    expect(studioPlanStatus(trial, Date.UTC(2027, 0, 17))?.warn).toBe(true)
    expect(showRelayPlan(true, false, false)).toBe(false)
    expect(showRelayPlan(false, false, false)).toBe(true)
  })
  it('ignores absent dates and stale signed-out capabilities', () => {
    expect(studioPlanStatus({ ...paid, expiresAt: null }, 0)).toBeNull()
    expect(studioPlanStatus({ ...paid, expiresAt: 1e20 }, 0)).toBeNull()
    expect(
      connectedStudioPlan({
        state: 'local',
        configured: true,
        activeProfileId: 'default',
        persistence: 'none',
        capabilities: { flags: {}, refreshedAt: 0, studioPlan: paid }
      })
    ).toBeUndefined()
  })
  it('defers to a relay entitlement failure even with a cached grant', () => {
    expect(showRelayPlan(true, true, true)).toBe(false)
    expect(showRelayPlan(false, true, true)).toBe(false)
  })
})
