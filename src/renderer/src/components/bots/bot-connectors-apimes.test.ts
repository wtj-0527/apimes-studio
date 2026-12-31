import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../../shared/branding/apimes-fork-mode'
import {
  accountConnectors,
  connectorOffered,
  offeredBotConnectors
} from './connectors/bot-connectors'

describe('connectors APIMes Studio offers', () => {
  // The test setup runs suites in upstream mode; this one checks the APIMes build.
  beforeEach(() => setApimesUpstreamTestMode(false))
  afterEach(() => setApimesUpstreamTestMode(true))

  it('hides the connectors that need Orca’s connector service', () => {
    // Without the host's connectorAccess (an older host, or the service closed): as before, none of them.
    expect(offeredBotConnectors().map((connector) => connector.id)).toEqual([
      'telegram',
      'lark',
      'google'
    ])
    expect(accountConnectors().map((connector) => connector.id)).toEqual([
      'telegram',
      'lark',
      'google'
    ])
    expect(connectorOffered('slack')).toBe(false)
    expect(connectorOffered('github')).toBe(false)
    expect(connectorOffered('google')).toBe(true)
    // A chat offer that is not a connector (webhook sign-in) is left to its card.
    expect(connectorOffered('webhook')).toBe(true)
  })

  it('offers GitHub and webhooks only where the host’s account and connector have them', () => {
    const ok = { state: 'ok', github: true, webhooks: true } as const
    expect(offeredBotConnectors(ok).map((connector) => connector.id)).toEqual([
      'telegram',
      'lark',
      'google',
      'github',
      'webhooks'
    ])
    expect(connectorOffered('slack', ok)).toBe(false)
    expect(connectorOffered('github', { ...ok, github: false })).toBe(false)
    expect(connectorOffered('github', { ...ok, state: 'plan-required' })).toBe(true)
  })

  it('keeps every connector upstream', () => {
    setApimesUpstreamTestMode(true)
    expect(offeredBotConnectors().map((connector) => connector.id)).toEqual([
      'slack',
      'teams',
      'discord',
      'telegram',
      'lark',
      'google',
      'linear',
      'github',
      'webhooks'
    ])
  })
})
