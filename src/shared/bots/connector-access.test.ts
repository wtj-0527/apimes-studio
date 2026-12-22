import { describe, expect, it } from 'vitest'
import {
  connectorAccessOf,
  connectorEntitled,
  readConnectorAccess,
  type ConnectorAccessInput
} from './connector-access'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 16)

function access(input: Partial<ConnectorAccessInput>) {
  return connectorAccessOf({
    gated: true,
    override: false,
    status: 'ok',
    stop: null,
    flags: {},
    plan: null,
    features: null,
    now: NOW,
    ...input
  })
}

describe('connectorAccessOf', () => {
  it('derives each Studio plan state from the capabilities and the mint refusal', () => {
    expect(access({ flags: {} }).state).toBe('off')
    expect(access({ status: 'signed-out', flags: null }).state).toBe('signed-out')
    expect(
      access({
        flags: { 'connector.use': false, 'studio.trial': true },
        plan: { expiresAt: null, trialDays: 7 }
      })
    ).toMatchObject({ state: 'trial-available', trialDays: 7 })
    expect(access({ flags: { 'connector.use': false } }).state).toBe('plan-required')
    expect(
      access({
        flags: { 'connector.use': false },
        plan: { expiresAt: NOW - DAY, trialDays: 7 }
      })
    ).toMatchObject({ state: 'lapsed', expiresAt: NOW - DAY, purgeAt: NOW + 29 * DAY })
    // A stale `connector.use` loses to the mint's own 402.
    expect(access({ flags: { 'connector.use': true }, stop: 'studio_plan_required' }).state).toBe(
      'plan-required'
    )
    expect(access({ flags: { 'connector.use': true }, stop: 'device_not_allowed' }).state).toBe(
      'device-not-allowed'
    )
    expect(access({ flags: { 'connector.use': true }, status: 'unreachable' }).state).toBe(
      'unreachable'
    )
    expect(
      access({ flags: { 'connector.use': true }, plan: { expiresAt: NOW + 3 * DAY, trialDays: 7 } })
    ).toMatchObject({ state: 'ok', expiresAt: NOW + 3 * DAY, expiringSoon: true })
    expect(
      access({
        flags: { 'connector.use': true },
        plan: { expiresAt: NOW + 30 * DAY, trialDays: 7 }
      })
    ).not.toHaveProperty('expiringSoon')
  })

  it('offers GitHub and webhooks only where the hello lists them, once it has', () => {
    const ok = { flags: { 'connector.use': true } }
    expect(access(ok)).toMatchObject({ github: true, webhooks: true })
    expect(access({ ...ok, features: new Set(['webhooks']) })).toMatchObject({
      github: false,
      webhooks: true
    })
  })
})

describe('connectorEntitled', () => {
  it('connects background work only with connector.use, or an unflagged account on a dev address', () => {
    expect(connectorEntitled({ gated: true, override: false, flags: {} })).toBe(false)
    expect(connectorEntitled({ gated: true, override: false, flags: null })).toBe(false)
    expect(
      connectorEntitled({ gated: true, override: false, flags: { 'connector.use': true } })
    ).toBe(true)
    expect(connectorEntitled({ gated: true, override: true, flags: {} })).toBe(true)
    expect(
      connectorEntitled({ gated: true, override: true, flags: { 'connector.use': false } })
    ).toBe(false)
    expect(connectorEntitled({ gated: false, override: false, flags: null })).toBe(true)
  })
})

it('reads an older host without connectorAccess as off', () => {
  expect(readConnectorAccess(undefined).state).toBe('off')
  expect(readConnectorAccess({ state: 'nonsense' }).state).toBe('off')
  expect(readConnectorAccess({ state: 'lapsed', expiresAt: 1, github: true })).toEqual({
    state: 'lapsed',
    expiresAt: 1,
    github: true,
    webhooks: false
  })
})

it('keeps trial identity after expiry and reserves the shorter warning for explicit trials', () => {
  const plan = { expiresAt: NOW + 7 * DAY, trialDays: 7, trial: true }
  const active = { flags: { 'connector.use': true }, plan }
  expect(access(active).expiringSoon).toBeUndefined()
  expect(access({ ...active, now: NOW + 4 * DAY })).toMatchObject({
    trial: true,
    expiringSoon: true
  })
  expect(
    readConnectorAccess(access({ plan, flags: { 'connector.use': false }, now: plan.expiresAt }))
  ).toMatchObject({ state: 'lapsed', trial: true })
  const legacy = access({ ...active, plan: { expiresAt: plan.expiresAt, trialDays: 7 } })
  expect(legacy.expiringSoon).toBe(true)
  expect(legacy.trial).toBeUndefined()
})
