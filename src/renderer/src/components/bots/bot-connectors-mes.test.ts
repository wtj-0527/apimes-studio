import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../../../shared/branding/mes-fork-mode'
import { accountConnectors, connectorOffered, offeredBotConnectors } from './bot-connectors'

describe('connectors APIMes Studio offers', () => {
  // The test setup runs suites in upstream mode; this one checks the Mes build.
  beforeEach(() => setMesUpstreamTestMode(false))
  afterEach(() => setMesUpstreamTestMode(true))

  it('hides the connectors that need Orca’s connector service', () => {
    expect(offeredBotConnectors().map((connector) => connector.id)).toEqual([
      'telegram',
      'lark',
      'google',
      'webhooks'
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

  it('keeps every connector upstream', () => {
    setMesUpstreamTestMode(true)
    expect(offeredBotConnectors().map((connector) => connector.id)).toEqual([
      'slack',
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
