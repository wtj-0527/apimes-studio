import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../branding/apimes-fork-mode'
import {
  apimesModelRoute,
  apimesRouteAccountKey,
  ownModelId,
  providerModelId,
  routesModelPerChat,
  withApimesTerminalRoute,
  withProviderModel,
  withProviderSessionModel,
  withoutApimesRoutingEnv
} from './apimes-model-route'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('apimes model route', () => {
  it('names official-account models own/<id> and keeps bare ids on APIMes', () => {
    expect(ownModelId('gpt-6-sol')).toBe('own/gpt-6-sol')
    expect(apimesModelRoute('own/gpt-6-sol')).toBe('own')
    expect(apimesModelRoute('gpt-6-sol')).toBe('apimes')
    expect(apimesModelRoute(undefined)).toBe('apimes')
    expect(providerModelId('own/opus')).toBe('opus')
    expect(providerModelId('opus')).toBe('opus')
    expect(apimesRouteAccountKey('own/opus')).not.toBe(apimesRouteAccountKey('opus'))
    expect(apimesRouteAccountKey(undefined)).toBe(apimesRouteAccountKey('opus'))
  })

  it('routes per chat only the agents that take APIMes for a whole launch', () => {
    expect(
      ['claude', 'claude-agent-teams', 'codex', 'cline', 'goose'].every(routesModelPerChat)
    ).toBe(true)
    expect(routesModelPerChat('opencode')).toBe(false)
  })

  it('hands the CLI the bare id and keeps unchanged options as they are', () => {
    const apimes = { model: 'opus', effort: 'high' }
    expect(withProviderModel(apimes)).toBe(apimes)
    expect(withProviderModel({ model: 'own/opus', effort: 'high' })).toEqual({
      model: 'opus',
      effort: 'high'
    })
    expect(withProviderSessionModel({ model: 'own/gpt-6', fast: true })).toEqual({
      model: 'gpt-6',
      fast: true
    })
  })

  it('drops the APIMes routing from an official-account terminal launch only', () => {
    const env = {
      ANTHROPIC_BASE_URL: 'https://x',
      ANTHROPIC_AUTH_TOKEN: 'k',
      APIMES_KEY: 'k',
      A: '1'
    }
    expect(withoutApimesRoutingEnv(env)).toEqual({ A: '1' })
    const plan = {
      agentEnv: env,
      agentArgs: '--x -c model_provider=apimes -c model_providers.apimes.name=APIMes'
    }
    expect(withApimesTerminalRoute('codex', 'own/gpt-6', plan)).toEqual({
      agentEnv: { A: '1' },
      agentArgs: '--x'
    })
    expect(withApimesTerminalRoute('codex', 'gpt-6', plan)).toBe(plan)
    expect(withApimesTerminalRoute('opencode', 'own/x', plan)).toBe(plan)
    setApimesUpstreamTestMode(true)
    expect(withApimesTerminalRoute('codex', 'own/gpt-6', plan)).toBe(plan)
  })

  it('gives Codex arguments saved outside the settings the image tool header', () => {
    const plan = { agentEnv: {}, agentArgs: '-c model_providers.apimes.wire_api=responses' }
    expect(withApimesTerminalRoute('codex', undefined, plan).agentArgs).toBe(
      '-c model_providers.apimes.wire_api=responses ' +
        '-c model_providers.apimes.http_headers.x-openai-actor-authorization=local-image-extension'
    )
  })

  it("drops Cline's and Goose's APIMes provider, never one the user set", () => {
    const cline = {
      CLINE_PROVIDER: 'openai-compatible',
      CLINE_API_KEY: 'k',
      CLINE_PROVIDER_SETTINGS_PATH: 'C:\\Users\\u\\.cline\\data\\settings\\apimes-providers.json',
      A: '1'
    }
    expect(withoutApimesRoutingEnv(cline)).toEqual({ A: '1' })
    const ownCline = { ...cline, CLINE_PROVIDER_SETTINGS_PATH: '/home/u/my-providers.json' }
    expect(withoutApimesRoutingEnv(ownCline)).toEqual(ownCline)
    const goose = { GOOSE_PROVIDER: 'custom_apimes', GOOSE_MODEL: 'gpt-6-sol', APIMES_KEY: 'k' }
    expect(withoutApimesRoutingEnv(goose)).toEqual({})
    const ownGoose = { GOOSE_PROVIDER: 'anthropic', GOOSE_MODEL: 'claude-opus-5-5' }
    expect(withoutApimesRoutingEnv(ownGoose)).toEqual(ownGoose)
  })
})
