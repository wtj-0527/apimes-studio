import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import {
  filterEnabledTuiAgents,
  isTuiAgentEnabled
} from '../../../shared/agent-launch/catalog/tui-agent-selection'
import type { AgentSessionModelCatalogResult } from '../../../shared/agent-session/agent-session-wire'
import type { AgentModelCatalogReadParams } from '../../native-chat/agent-model-catalog/agent-model-catalog-service-contract'
import {
  createApimesModelList,
  parseApimesModels,
  withApimesModelRows,
  withApimesModels,
  type ApimesModel
} from './apimes-model-catalog'

const BASE = 'https://apimes.example'
const SIGNED_IN = { ANTHROPIC_BASE_URL: `${BASE}/`, ANTHROPIC_AUTH_TOKEN: 'sk-apimes-1' }

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

function modelsResponse(ids: string[]): Response {
  return new Response(
    JSON.stringify({
      object: 'list',
      data: ids.map((id) => ({
        id,
        object: 'model',
        owned_by: 'openai',
        display_name: id.toUpperCase()
      }))
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  )
}

function claudeListing(): AgentSessionModelCatalogResult {
  return {
    origin: 'probe',
    fetchedAt: 1,
    models: [
      {
        id: 'opus',
        label: 'Opus',
        resolvedModel: 'claude-opus-5-5',
        isDefault: true,
        efforts: [{ value: 'high', label: 'High' }]
      },
      { id: 'haiku', label: 'Haiku', isDefault: false, efforts: [] }
    ]
  }
}

const ids = (result: AgentSessionModelCatalogResult) =>
  result.origin === 'unknown' ? null : result.models.map((row) => row.id)

describe('APIMes agents', () => {
  it('keeps every agent enabled; only the user disables one', () => {
    expect(filterEnabledTuiAgents(['claude', 'codex', 'grok', 'opencode', 'copilot'])).toEqual([
      'claude',
      'codex',
      'grok',
      'opencode',
      'copilot'
    ])
    expect(isTuiAgentEnabled('grok')).toBe(true)
    expect(isTuiAgentEnabled('codex', ['codex'])).toBe(false)
  })
})

describe('parseApimesModels', () => {
  it('keeps every model with its display name and protocol, once each', () => {
    expect(
      parseApimesModels({
        data: [
          { id: 'gpt-6-sol', owned_by: 'openai', display_name: 'GPT-6 Sol' },
          { id: 'gpt-image-2', owned_by: 'OpenAI' },
          { id: 'claude-fable-5-2', owned_by: 'anthropic' },
          { id: 'deepseek-v5', owned_by: 'deepseek' },
          { id: 'mystery' },
          { id: 'gpt-6-sol' },
          { id: '' },
          {}
        ]
      })
    ).toEqual([
      { id: 'gpt-6-sol', label: 'GPT-6 Sol', protocol: 'responses' },
      { id: 'gpt-image-2', label: 'gpt-image-2', protocol: 'responses' },
      { id: 'claude-fable-5-2', label: 'claude-fable-5-2', protocol: 'messages' },
      { id: 'deepseek-v5', label: 'deepseek-v5', protocol: 'chat' },
      { id: 'mystery', label: 'mystery', protocol: 'chat' }
    ])
    expect(parseApimesModels(null)).toEqual([])
    expect(parseApimesModels({ data: 'x' })).toEqual([])
  })
})

describe('createApimesModelList', () => {
  it('asks APIMes with the signed-in key and caches the answer', async () => {
    const requests: { url: string; authorization: string | null }[] = []
    let ids = ['gpt-6-sol']
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      requests.push({ url, authorization: new Headers(init.headers).get('Authorization') })
      return modelsResponse(ids)
    })
    let now = 0
    const list = createApimesModelList({
      claudeEnv: () => SIGNED_IN,
      baseUrl: () => BASE,
      fetch,
      now: () => now
    })
    expect(list.signedIn()).toBe(true)
    expect(await list.current()).toEqual([
      { id: 'gpt-6-sol', label: 'GPT-6-SOL', protocol: 'responses' }
    ])
    expect(requests).toEqual([{ url: `${BASE}/v1/models`, authorization: 'Bearer sk-apimes-1' }])
    await list.current()
    expect(fetch).toHaveBeenCalledTimes(1)
    // Stale: the old list answers while the refresh runs.
    now = 11 * 60_000
    ids = ['gpt-6-sol', 'gpt-6.2-astra']
    expect(await list.current()).toHaveLength(1)
    await vi.waitFor(async () => expect(await list.current()).toHaveLength(2))
  })

  it('is null when APIMes is not signed in to this APIMes', async () => {
    const fetch = vi.fn(async () => modelsResponse([]))
    const list = createApimesModelList({
      claudeEnv: () => ({ ANTHROPIC_BASE_URL: 'https://other.example', ANTHROPIC_AUTH_TOKEN: 'k' }),
      baseUrl: () => BASE,
      fetch
    })
    expect(list.signedIn()).toBe(false)
    expect(await list.current()).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('keeps the agent list alone when APIMes fails', async () => {
    const list = createApimesModelList({
      claudeEnv: () => SIGNED_IN,
      baseUrl: () => BASE,
      fetch: async () => new Response('', { status: 502 })
    })
    expect(await list.current()).toEqual([])
  })
})

describe('withApimesModelRows', () => {
  const models: ApimesModel[] = [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', protocol: 'messages' },
    { id: 'gpt-6-sol', label: 'GPT-6 Sol', protocol: 'responses' },
    { id: 'deepseek-v5', label: 'DeepSeek V5', protocol: 'chat' }
  ]
  const listing = (...rowIds: string[]): AgentSessionModelCatalogResult => ({
    origin: 'probe',
    fetchedAt: 1,
    models: rowIds.map((id) => ({ id, label: id, isDefault: false, efforts: [] }))
  })

  it('names each model the way Kimi and Qwen Code list their APIMes entries', () => {
    expect(ids(withApimesModelRows('kimi', listing(), models))).toEqual([
      'apimes/claude-opus-5-5',
      'apimes/gpt-6-sol',
      'apimes/deepseek-v5'
    ])
    expect(ids(withApimesModelRows('qwen-code', listing(), models))).toEqual([
      'claude-opus-5-5(anthropic)',
      'gpt-6-sol(openai)',
      'deepseek-v5(openai)'
    ])
  })

  it('gives every routed agent every APIMes model', () => {
    expect(ids(withApimesModelRows('pi', listing('apimes/x'), models))).toEqual([
      'apimes/claude-opus-5-5',
      'apimes/gpt-6-sol',
      'apimes/deepseek-v5'
    ])
  })

  it("lists Qwen Code's own auth types beside APIMes's entries", () => {
    expect(
      ids(
        withApimesModelRows(
          'qwen-code',
          listing('claude-opus-5-5(anthropic)', 'coder-model(qwen-subscription)'),
          models
        )
      )
    ).toEqual([
      'claude-opus-5-5(anthropic)',
      'gpt-6-sol(openai)',
      'deepseek-v5(openai)',
      'coder-model(qwen-subscription)'
    ])
  })

  it("lists the agent's own account's models after APIMes's where the id names the provider", () => {
    const dsh = withApimesModelRows(
      'dsh',
      listing(
        '["apimes-responses","gpt-6-sol"]',
        '["deepseek-official","deepseek-v4-flash"]',
        'apimes-messages/claude-opus-5-5'
      ),
      models
    )
    expect(ids(dsh)).toEqual([
      'apimes-messages/claude-opus-5-5',
      'apimes-responses/gpt-6-sol',
      'apimes/deepseek-v5',
      '["deepseek-official","deepseek-v4-flash"]'
    ])
    expect(dsh.origin !== 'unknown' && dsh.models.map((row) => row.description ?? null)).toEqual([
      'APIMes',
      'APIMes',
      'APIMes',
      null
    ])
    expect(
      ids(
        withApimesModelRows('opencode', listing('apimes/gpt-6-sol', 'deepseek/deepseek-chat'), [])
      )
    ).toEqual(['deepseek/deepseek-chat'])
    expect(
      ids(withApimesModelRows('hermes', listing('custom:apimes:gpt-6-sol', 'nous/hermes-5'), []))
    ).toEqual(['nous/hermes-5'])
    expect(ids(withApimesModelRows('grok', listing('apimes-gpt-6-sol', 'grok-5'), []))).toEqual([
      'grok-5'
    ])
  })

  it("lists the own models of agents routed per launch as own/<id> after APIMes's", () => {
    for (const agent of ['claude', 'codex', 'cline', 'goose']) {
      expect(ids(withApimesModelRows(agent, listing('opus', 'gpt-5'), models))).toEqual([
        'claude-opus-5-5',
        'gpt-6-sol',
        'deepseek-v5',
        'own/opus',
        'own/gpt-5'
      ])
    }
  })

  it("keeps an official sign-out of an agent routed per launch out of the chat's status", () => {
    const signedOut = {
      ...listing('opus'),
      unavailable: { reason: 'notSignedIn' as const }
    }
    const claude = withApimesModelRows('claude', signedOut, models)
    expect(ids(claude)).toEqual(['claude-opus-5-5', 'gpt-6-sol', 'deepseek-v5'])
    expect(claude.unavailable).toBeUndefined()
    expect(withApimesModelRows('pi', signedOut, models).unavailable).toEqual(signedOut.unavailable)
  })

  it("hides the agent's own models while its own login is missing or it has not listed", () => {
    const own = listing('deepseek/deepseek-chat')
    expect(ids(withApimesModelRows('opencode', own, [], Date.now, true))).toEqual([])
    const signedOut = { ...own, unavailable: { reason: 'notSignedIn' as const } }
    expect(ids(withApimesModelRows('opencode', signedOut, []))).toEqual([])
  })

  it('lists no built-in names while the agent has not listed', () => {
    const unknown: AgentSessionModelCatalogResult = { origin: 'unknown', listingInProgress: true }
    const result = withApimesModelRows('claude', unknown, models, () => 42)
    expect(ids(result)).toEqual(['claude-opus-5-5', 'gpt-6-sol', 'deepseek-v5'])
    expect(result.origin !== 'unknown' && result.fetchedAt).toBe(42)
    expect(result.listingInProgress).toBe(true)
    expect(result.origin !== 'unknown' && result.models.some((row) => row.isDefault)).toBe(false)
    expect(ids(withApimesModelRows('claude', unknown, null))).toEqual([])
  })

  it('lists every model for the OpenCode forks; MiMo takes no reasoning level', () => {
    for (const agent of ['kilo', 'mimo-code']) {
      expect(ids(withApimesModelRows(agent, listing(), models))).toEqual([
        'apimes/claude-opus-5-5',
        'apimes/gpt-6-sol',
        'apimes/deepseek-v5'
      ])
    }
    const mimo = withApimesModelRows('mimo-code', listing(), models)
    expect(mimo.origin !== 'unknown' && mimo.models.every((row) => row.efforts.length === 0)).toBe(
      true
    )
    const kilo = withApimesModelRows('kilo', listing(), models)
    expect(kilo.origin !== 'unknown' && kilo.models[0].efforts.length).toBeGreaterThan(0)
  })

  it('gives Claude models Low to Max and GPT models Low to Max, plus Ultra in Codex', () => {
    const fiveLevels = ['low', 'medium', 'high', 'xhigh', 'max']
    for (const agent of ['claude', 'codex', 'pi']) {
      const result = withApimesModelRows(agent, claudeListing(), models)
      const row = (index: number) => (result.origin === 'unknown' ? null : result.models[index])
      expect(row(0)?.efforts.map((e) => e.value)).toEqual(fiveLevels)
      expect(row(1)?.efforts.map((e) => e.value)).toEqual(
        agent === 'codex' ? [...fiveLevels, 'ultra'] : fiveLevels
      )
      expect(row(1)?.efforts[0]?.description).toBe('Fast responses with lighter reasoning')
      // DeepSeek is neither family and no listing knows it: no levels are guessed.
      expect(row(2)?.efforts).toEqual([])
    }
  })

  it('declares no default level, so an unpicked effort shows Default as upstream does', () => {
    const result = withApimesModelRows('codex', claudeListing(), models)
    // APIMes's rows; the official account's keep what the agent's own listing declares.
    for (const row of result.origin === 'unknown'
      ? []
      : result.models.filter((entry) => entry.description === 'APIMes')) {
      expect(row.defaultEffort).toBeUndefined()
      expect(row.declaredDefaultEffort).toBeNull()
    }
  })

  it("takes another model's levels from the agent's listing or built-in catalog", () => {
    const own: AgentSessionModelCatalogResult = {
      origin: 'probe',
      fetchedAt: 1,
      models: [
        {
          id: 'deepseek-v5',
          label: 'DeepSeek',
          isDefault: false,
          efforts: [{ value: 'high', label: 'High' }],
          defaultEffort: 'high'
        }
      ]
    }
    const result = withApimesModelRows('codex', own, models)
    expect(result.origin !== 'unknown' && result.models[2]).toEqual({
      id: 'deepseek-v5',
      label: 'DeepSeek V5',
      description: 'APIMes',
      isDefault: false,
      efforts: [{ value: 'high', label: 'High' }],
      defaultEffort: 'high',
      declaredDefaultEffort: 'high'
    })
    const builtIn = withApimesModelRows('claude', listing(), [
      { id: 'opus', label: 'Opus', protocol: 'chat' }
    ])
    expect(builtIn.origin !== 'unknown' && builtIn.models[0]?.efforts.length).toBeGreaterThan(0)
  })

  it('keeps an unrouted agent on its own listing only while its own login lists it', () => {
    const own = listing('cursor-auto')
    expect(withApimesModelRows('cursor', own, models)).toBe(own)
    const signedOut = { ...own, unavailable: { reason: 'notSignedIn' as const } }
    expect(ids(withApimesModelRows('cursor', signedOut, models))).toEqual([])
    expect(ids(withApimesModelRows('cursor', { origin: 'unknown' }, models))).toEqual([])
  })
})

describe('withApimesModels', () => {
  it('answers read and prepareSaved with the APIMes models', async () => {
    const read = vi.fn(async (_params: { agent: string }) => claudeListing())
    const service = { read, prepareSaved: read }
    const wrapped = withApimesModels(service, {
      current: async () => [{ id: 'gpt-6-sol', label: 'GPT-6 Sol', protocol: 'responses' }],
      signedIn: () => true,
      refreshing: () => null
    })
    for (const answer of [
      await wrapped.read({ agent: 'claude' }),
      await wrapped.prepareSaved({ agent: 'codex' })
    ]) {
      expect(ids(answer)).toEqual(['gpt-6-sol', 'own/opus', 'own/haiku'])
    }
    // Kimi is not routed: it keeps its own listing.
    expect(ids(await wrapped.read({ agent: 'cursor' }))).toEqual(['opus', 'haiku'])
  })

  it('brings a model new on APIMes to the picker that is open, with no app update', async () => {
    let served = ['claude-fable-5-1']
    let answered = Promise.resolve()
    let now = 0
    const read = vi.fn(async (_params: { agent: string; waitForListing?: boolean }) =>
      claudeListing()
    )
    const wrapped = withApimesModels(
      { read, prepareSaved: read },
      createApimesModelList({
        claudeEnv: () => SIGNED_IN,
        baseUrl: () => BASE,
        fetch: () => answered.then(() => modelsResponse(served)),
        now: () => now
      })
    )
    const own = ['own/opus', 'own/haiku']
    const first = await wrapped.read({ agent: 'claude' })
    expect(ids(first)).toEqual(['claude-fable-5-1', ...own])
    expect(first.listingInProgress).toBeUndefined()
    served = ['claude-fable-5-1', 'claude-fable-5-2']
    now = 11 * 60_000
    let answer = (): void => undefined
    answered = new Promise((resolve) => {
      answer = resolve
    })
    const stale = await wrapped.read({ agent: 'claude' })
    expect(ids(stale)).toEqual(['claude-fable-5-1', ...own])
    expect(stale.listingInProgress).toBe(true)
    const following = wrapped.read({ agent: 'claude', waitForListing: true })
    answer()
    const followed = await following
    expect(ids(followed)).toEqual(['claude-fable-5-1', 'claude-fable-5-2', ...own])
    expect(followed.listingInProgress).toBeUndefined()
  })

  it('leaves a verified-only read the agent has not listed alone', async () => {
    const read = vi.fn(
      async (_params: AgentModelCatalogReadParams): Promise<AgentSessionModelCatalogResult> => ({
        origin: 'unknown'
      })
    )
    const wrapped = withApimesModels(
      { read, prepareSaved: read },
      {
        current: async () => [{ id: 'gpt-6-sol', label: 'GPT-6 Sol', protocol: 'responses' }],
        signedIn: () => true,
        refreshing: () => null
      }
    )
    expect(ids(await wrapped.read({ agent: 'codex' }))).toEqual(['gpt-6-sol'])
    expect((await wrapped.read({ agent: 'codex', verifiedOnly: true })).origin).toBe('unknown')
  })

  it("signed out of APIMes, lists an agent's own models only under its own login", async () => {
    let answer: AgentSessionModelCatalogResult = claudeListing()
    const read = vi.fn(async (_params: AgentModelCatalogReadParams) => answer)
    const wrapped = withApimesModels(
      { read, prepareSaved: read },
      { current: async () => null, signedIn: () => false, refreshing: () => null }
    )
    expect(ids(await wrapped.read({ agent: 'claude' }))).toEqual(['opus', 'haiku'])
    answer = { ...claudeListing(), unavailable: { reason: 'notSignedIn' } }
    expect(ids(await wrapped.read({ agent: 'claude' }))).toEqual([])
    answer = { origin: 'unknown' }
    expect(ids(await wrapped.read({ agent: 'cursor' }))).toEqual([])
  })

  it("signed in, asks for the own login only of agents that list their own models beside APIMes's", async () => {
    const read = vi.fn(async (_params: { agent: string }) => claudeListing())
    const loginMissing = vi.fn(async (agent: string) => agent === 'grok')
    const wrapped = withApimesModels(
      { read, prepareSaved: read },
      { current: async () => [], signedIn: () => true, refreshing: () => null },
      loginMissing
    )
    expect(ids(await wrapped.read({ agent: 'grok' }))).toEqual([])
    expect(ids(await wrapped.read({ agent: 'pi' }))).toEqual(['opus', 'haiku'])
    expect(ids(await wrapped.read({ agent: 'claude' }))).toEqual(['own/opus', 'own/haiku'])
    expect(loginMissing.mock.calls.map(([agent]) => agent)).toEqual(['grok', 'pi'])
  })

  it('lists nothing for an agent whose own login is missing though its listing named models', async () => {
    const read = vi.fn(async (_params: { agent: string }) => claudeListing())
    const wrapped = withApimesModels(
      { read, prepareSaved: read },
      { current: async () => null, signedIn: () => false, refreshing: () => null },
      async (agent) => agent === 'grok'
    )
    expect(ids(await wrapped.read({ agent: 'grok' }))).toEqual([])
    expect(ids(await wrapped.read({ agent: 'claude' }))).toEqual(['opus', 'haiku'])
  })

  it('is the upstream service in upstream mode', () => {
    setApimesUpstreamTestMode(true)
    const service = { read: vi.fn(async () => claudeListing()), prepareSaved: vi.fn() }
    expect(
      withApimesModels(service, {
        current: async () => null,
        signedIn: () => false,
        refreshing: () => null
      })
    ).toBe(service)
  })
})
