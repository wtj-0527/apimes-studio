import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import {
  apimesRouteLaunchAccountKey,
  routedAcquisition,
  withApimesProviderModels,
  withApimesProviderOptionValue,
  withApimesRouteAccount,
  withApimesRouteCurrent
} from './apimes-session-route'
import { withoutApimesCodexArgTokens } from './apimes-session-launch-route'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('apimes session route', () => {
  it('gives the agent bare model ids in starts, sends and option writes', () => {
    expect(
      withApimesProviderModels({
        options: { model: 'own/opus' },
        executionOptions: { model: 'own/opus' }
      })
    ).toEqual({ options: { model: 'opus' }, executionOptions: { model: 'opus' } })
    const apimes = { executionOptions: { model: 'opus' } }
    expect(withApimesProviderModels(apimes)).toBe(apimes)
    expect(withApimesProviderOptionValue({ key: 'model', value: 'own/gpt-6' }).value).toBe('gpt-6')
    expect(withApimesProviderOptionValue({ key: 'effort', value: 'own/x' }).value).toBe('own/x')
  })

  it('names the route a Claude or Codex child launched on, keeping it out of the launched account', async () => {
    const acquired = await routedAcquisition(
      { identity: { agent: 'codex' }, options: { model: 'own/gpt-6' } },
      async (input): Promise<{ acquisitionGeneration: string; accountKey?: string }> => {
        expect(input.options?.model).toBe('gpt-6')
        return { acquisitionGeneration: 'g' }
      }
    )
    expect(acquired).toEqual({
      acquisitionGeneration: 'g',
      accountKey: apimesRouteLaunchAccountKey('codex', 'own/gpt-6')
    })
    // An agent with its own account key keeps it; other agents get none.
    expect(withApimesRouteAccount('codex', 'own/x', { accountKey: 'a' })).toEqual({
      accountKey: 'a'
    })
    expect(withApimesRouteAccount('opencode', 'own/x', {})).toEqual({})
    expect(apimesRouteLaunchAccountKey('opencode', 'own/x')).toBeNull()
  })

  it.each(['claude', 'codex'])(
    'rechecks %s routes after restart without replacing provider proof',
    (agent) => {
      const proof = { kind: 'fresh', route: 'managed', accountId: 'official' } as const
      const fresh = (model: string) =>
        withApimesRouteAccount<{ launchAccount: typeof proof; accountKey?: string }>(agent, model, {
          launchAccount: proof
        })
      expect(fresh('own/model')).toEqual({ launchAccount: proof, accountKey: 'apimes-route:own' })
      expect(fresh('model')).toEqual({ launchAccount: proof, accountKey: 'apimes-route:apimes' })
      const kept = withApimesRouteAccount(agent, 'model', {
        launchAccount: { kind: 'kept' as const, keptAccountKey: 'apimes-route:own' }
      })
      expect(kept.launchAccount.keptAccountKey).toBe('apimes-route:own')
      expect(
        withApimesRouteAccount(agent, 'own/model', { launchAccount: { kind: 'kept' as const } })
      ).toEqual({
        accountKey: 'apimes-route:unverified',
        launchAccount: { kind: 'kept', keptAccountKey: 'apimes-route:unverified' }
      })
    }
  )

  it('makes a pick across the groups read as another account', () => {
    expect(apimesRouteLaunchAccountKey('claude', 'own/opus')).not.toBe(
      apimesRouteLaunchAccountKey('claude', 'opus')
    )
    expect(apimesRouteLaunchAccountKey('claude', 'sonnet')).toBe(
      apimesRouteLaunchAccountKey('claude', 'opus')
    )
  })

  it("reports the running official-account model under the picker's id", () => {
    const read = { current: { model: 'opus' } }
    expect(withApimesRouteCurrent('claude', 'own/opus', read)).toEqual({
      current: { model: 'own/opus' }
    })
    expect(withApimesRouteCurrent('claude', 'opus', read)).toBe(read)
    expect(withApimesRouteCurrent('claude', 'own/sonnet', read)).toBe(read)
  })

  it("strips only Codex's APIMes provider overrides from its arguments", () => {
    expect(
      withoutApimesCodexArgTokens([
        '-c',
        'hooks.state=off',
        '-c',
        'model_provider=apimes',
        '-c',
        'model_providers.apimes.base_url=https://www.apimes.com/v1',
        'app-server'
      ])
    ).toEqual(['-c', 'hooks.state=off', 'app-server'])
  })
})
