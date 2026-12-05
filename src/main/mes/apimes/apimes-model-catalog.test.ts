import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../../shared/branding/mes-fork-mode'
import {
  filterEnabledTuiAgents,
  isTuiAgentEnabled
} from '../../../shared/agent-launch/catalog/tui-agent-selection'
import type { AgentSessionModelCatalogResult } from '../../../shared/agent-session/agent-session-wire'
import {
  createApimesModelList,
  parseApimesModels,
  withApimesModelRows,
  withApimesModels,
  type ApimesModel
} from './apimes-model-catalog'

const BASE = 'https://apimes.example'
const SIGNED_IN = { ANTHROPIC_BASE_URL: `${BASE}/`, ANTHROPIC_AUTH_TOKEN: 'sk-apimes-1' }

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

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

  it('is null when Mes is not signed in to this APIMes', async () => {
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
    { id: 'HAIKU', label: 'Haiku', protocol: 'messages' },
    { id: 'gpt-6-sol', label: 'GPT-6 Sol', protocol: 'responses' },
    { id: 'deepseek-v5', label: 'DeepSeek V5', protocol: 'chat' }
  ]
  const ids = (result: AgentSessionModelCatalogResult) =>
    result.origin === 'unknown' ? null : result.models.map((row) => row.id)
  const listing = (...rowIds: string[]): AgentSessionModelCatalogResult => ({
    origin: 'probe',
    fetchedAt: 1,
    models: rowIds.map((id) => ({ id, label: id, isDefault: false, efforts: [] }))
  })

  it('gives Claude Code only the Claude models, which it speaks natively', () => {
    const result = withApimesModelRows('claude', listing('sonnet'), models)
    expect(ids(result)).toEqual(['sonnet', 'claude-opus-5-5', 'HAIKU'])
    expect(result.origin !== 'unknown' && result.models[1]).toEqual({
      id: 'claude-opus-5-5',
      label: 'Claude Opus 5.5',
      description: 'APIMes',
      isDefault: false,
      efforts: []
    })
    expect(ids(withApimesModelRows('claude-agent-teams', listing(), models))).toEqual([
      'claude-opus-5-5',
      'HAIKU'
    ])
  })

  it('gives Codex only the GPT models', () => {
    expect(ids(withApimesModelRows('codex', listing('gpt-6-sol'), models))).toEqual(['gpt-6-sol'])
    expect(ids(withApimesModelRows('codex', listing(), models))).toEqual(['gpt-6-sol'])
  })

  it('gives Pi every model under its APIMes provider', () => {
    expect(ids(withApimesModelRows('pi', listing('apimes/HAIKU'), models))).toEqual([
      'apimes/HAIKU',
      'apimes/claude-opus-5-5',
      'apimes/gpt-6-sol',
      'apimes/deepseek-v5'
    ])
  })

  it('leaves an agent APIMes does not route on its own listing', () => {
    const own = listing('grok-5')
    expect(withApimesModelRows('grok', own, models)).toBe(own)
  })

  it('changes nothing without an APIMes model the agent can carry', () => {
    const own = claudeListing()
    expect(withApimesModelRows('claude', own, null)).toBe(own)
    const unknown: AgentSessionModelCatalogResult = { origin: 'unknown' }
    expect(withApimesModelRows('claude', unknown, null)).toBe(unknown)
    const gptOnly = models.filter((model) => model.protocol === 'responses')
    expect(withApimesModelRows('claude', own, gptOnly)).toBe(own)
  })

  it('lists the built-in names and then the carried APIMes models when the agent lists none', () => {
    const unknown: AgentSessionModelCatalogResult = { origin: 'unknown', listingInProgress: true }
    const result = withApimesModelRows('claude', unknown, models, () => 42)
    expect(result.origin).toBe('probe')
    if (result.origin === 'unknown') {
      return
    }
    expect(result.fetchedAt).toBe(42)
    expect(result.listingInProgress).toBe(true)
    const rows = result.models.map((row) => row.id)
    expect(rows.slice(0, 4)).toEqual(['fable', 'opus', 'sonnet', 'haiku'])
    // HAIKU is the built-in haiku already; GPT and DeepSeek are not Claude Code's to carry.
    expect(rows.slice(4)).toEqual(['claude-opus-5-5'])
    expect(result.models.some((row) => row.isDefault)).toBe(false)
  })
})

describe('withApimesModels', () => {
  it('extends read and prepareSaved answers for the agents that carry the model', async () => {
    const read = vi.fn(async (_params: { agent: string }) => claudeListing())
    const service = { read, prepareSaved: read }
    const wrapped = withApimesModels(service, {
      current: async () => [{ id: 'gpt-6-sol', label: 'GPT-6 Sol', protocol: 'responses' }],
      signedIn: () => true
    })
    for (const answer of [
      await wrapped.read({ agent: 'codex' }),
      await wrapped.prepareSaved({ agent: 'codex' })
    ]) {
      expect(answer.origin !== 'unknown' && answer.models.at(-1)?.id).toBe('gpt-6-sol')
    }
    // Claude Code does not speak Responses; Grok is not routed: both keep their own listing.
    for (const agent of ['claude', 'grok']) {
      const answer = await wrapped.read({ agent })
      expect(answer.origin !== 'unknown' && answer.models.at(-1)?.id).toBe('haiku')
    }
  })

  it('answers an unlisted agent with APIMes models, but not a verified-only read', async () => {
    const read = vi.fn(
      async (_params: {
        agent: string
        verifiedOnly?: boolean
      }): Promise<AgentSessionModelCatalogResult> => ({
        origin: 'unknown'
      })
    )
    const wrapped = withApimesModels(
      { read, prepareSaved: read },
      {
        current: async () => [{ id: 'gpt-6-sol', label: 'GPT-6 Sol', protocol: 'responses' }],
        signedIn: () => true
      }
    )
    const shown = await wrapped.read({ agent: 'codex' })
    expect(shown.origin !== 'unknown' && shown.models.at(-1)?.id).toBe('gpt-6-sol')
    expect((await wrapped.read({ agent: 'codex', verifiedOnly: true })).origin).toBe('unknown')
  })

  it('offers no model for any agent before signing in to APIMes', async () => {
    const read = vi.fn(
      async (_params: {
        agent: string
        verifiedOnly?: boolean
      }): Promise<AgentSessionModelCatalogResult> => claudeListing()
    )
    const wrapped = withApimesModels(
      { read, prepareSaved: read },
      { current: async () => null, signedIn: () => false }
    )
    const claude = await wrapped.read({ agent: 'claude' })
    expect(claude.origin !== 'unknown' && claude.models).toEqual([])
    const other = await wrapped.read({ agent: 'grok' })
    expect(other.origin !== 'unknown' && other.models).toEqual([])
  })

  it('is the upstream service in upstream mode', () => {
    setMesUpstreamTestMode(true)
    const service = { read: vi.fn(async () => claudeListing()), prepareSaved: vi.fn() }
    expect(withApimesModels(service, { current: async () => null, signedIn: () => false })).toBe(
      service
    )
  })
})
