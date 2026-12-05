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
  withApimesModels
} from './apimes-model-catalog'

const BASE = 'https://apimes.example'
const SIGNED_IN = { ANTHROPIC_BASE_URL: `${BASE}/`, ANTHROPIC_AUTH_TOKEN: 'sk-apimes-1' }

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

function modelsResponse(ids: string[]): Response {
  return new Response(
    JSON.stringify({
      object: 'list',
      data: ids.map((id) => ({ id, object: 'model', display_name: id.toUpperCase() }))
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
  it('leaves only Claude Code and Codex enabled', () => {
    expect(filterEnabledTuiAgents(['claude', 'codex', 'grok', 'opencode', 'copilot'])).toEqual([
      'claude',
      'codex'
    ])
    expect(isTuiAgentEnabled('grok')).toBe(false)
    expect(isTuiAgentEnabled('codex', ['codex'])).toBe(false)
    setMesUpstreamTestMode(true)
    expect(filterEnabledTuiAgents(['claude', 'grok'])).toEqual(['claude', 'grok'])
  })
})

describe('parseApimesModels', () => {
  it('keeps every model with its display name, once each', () => {
    expect(
      parseApimesModels({
        data: [
          { id: 'gpt-6-sol', display_name: 'GPT-6 Sol' },
          { id: 'gpt-image-2.6-flare' },
          { id: 'gpt-image-2' },
          { id: 'text-embedding-3' },
          { id: 'claude-fable-5-2' },
          { id: 'gpt-6-sol' },
          { id: '' },
          {}
        ]
      })
    ).toEqual([
      { id: 'gpt-6-sol', label: 'GPT-6 Sol' },
      { id: 'gpt-image-2.6-flare', label: 'gpt-image-2.6-flare' },
      { id: 'gpt-image-2', label: 'gpt-image-2' },
      { id: 'text-embedding-3', label: 'text-embedding-3' },
      { id: 'claude-fable-5-2', label: 'claude-fable-5-2' }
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
    expect(await list.current()).toEqual([{ id: 'gpt-6-sol', label: 'GPT-6-SOL' }])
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
  const models = [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
    { id: 'HAIKU', label: 'Haiku' },
    { id: 'gpt-6-sol', label: 'GPT-6 Sol' }
  ]

  it('appends the models the agent does not list itself', () => {
    const result = withApimesModelRows('claude', claudeListing(), models)
    expect(result.origin !== 'unknown' && result.models.map((row) => row.id)).toEqual([
      'opus',
      'haiku',
      'gpt-6-sol'
    ])
    const added = result.origin !== 'unknown' ? result.models[2] : null
    expect(added).toEqual({
      id: 'gpt-6-sol',
      label: 'GPT-6 Sol',
      description: 'APIMes',
      isDefault: false,
      efforts: []
    })
  })

  it('changes nothing without an APIMes list', () => {
    const listing = claudeListing()
    expect(withApimesModelRows('claude', listing, null)).toBe(listing)
    const unknown: AgentSessionModelCatalogResult = { origin: 'unknown' }
    expect(withApimesModelRows('claude', unknown, null)).toBe(unknown)
  })

  it('lists every APIMes model for an agent outside Claude Code and Codex', () => {
    const result = withApimesModelRows('grok', { origin: 'unknown' }, models, () => 7)
    // Grok's own names first, then every APIMes model.
    expect(result.origin !== 'unknown' && result.models.map((row) => row.id)).toEqual(
      expect.arrayContaining(models.map((model) => model.id))
    )
  })

  it('lists the built-in names and then every APIMes model when the agent lists none', () => {
    const unknown: AgentSessionModelCatalogResult = { origin: 'unknown', listingInProgress: true }
    const result = withApimesModelRows('claude', unknown, models, () => 42)
    expect(result.origin).toBe('probe')
    if (result.origin === 'unknown') {
      return
    }
    expect(result.fetchedAt).toBe(42)
    expect(result.listingInProgress).toBe(true)
    const ids = result.models.map((row) => row.id)
    expect(ids.slice(0, 4)).toEqual(['fable', 'opus', 'sonnet', 'haiku'])
    // HAIKU is the built-in haiku already; the rest of APIMes's list follows.
    expect(ids.slice(4)).toEqual(['claude-opus-5-5', 'gpt-6-sol'])
    // Nothing is presented as the default model.
    expect(result.models.some((row) => row.isDefault)).toBe(false)
  })
})

describe('withApimesModels', () => {
  it('extends read and prepareSaved answers for every agent', async () => {
    const read = vi.fn(async (_params: { agent: string }) => claudeListing())
    const service = { read, prepareSaved: read }
    const wrapped = withApimesModels(service, {
      current: async () => [{ id: 'gpt-6-sol', label: 'GPT-6 Sol' }],
      signedIn: () => true
    })
    for (const answer of [
      await wrapped.read({ agent: 'codex' }),
      await wrapped.prepareSaved({ agent: 'claude' })
    ]) {
      expect(answer.origin !== 'unknown' && answer.models.at(-1)?.id).toBe('gpt-6-sol')
    }
    const other = await wrapped.read({ agent: 'grok' })
    expect(other.origin !== 'unknown' && other.models.at(-1)?.id).toBe('gpt-6-sol')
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
        current: async () => [{ id: 'gpt-6-sol', label: 'GPT-6 Sol' }],
        signedIn: () => true
      }
    )
    const shown = await wrapped.read({ agent: 'claude' })
    expect(shown.origin !== 'unknown' && shown.models.at(-1)?.id).toBe('gpt-6-sol')
    expect((await wrapped.read({ agent: 'claude', verifiedOnly: true })).origin).toBe('unknown')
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
