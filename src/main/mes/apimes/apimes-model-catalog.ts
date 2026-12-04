// Mes fork layer (docs/mes/FORK.md): the model pickers of the agents APIMes carries (Claude Code,
// Codex) list every model the signed-in APIMes key serves (GET /v1/models), after the agent's own
// listing. APIMes routes /v1/messages and /v1/responses to either platform, so each agent can run
// every model. Only the catalog answer changes; the agent's listing and its stored catalog are
// left as upstream keeps them. No Electron imports: the catalog may run in the orcad daemon.
import { isMesForkActive } from '../../../shared/branding/mes-fork-mode'
import { APIMES_AGENTS } from '../../../shared/mes/apimes/apimes-agents'
import { apimesBaseUrl, readApimesKey } from '../../../shared/mes/apimes/apimes-agent-routing'
import type { AgentSessionModelCatalogResult } from '../../../shared/agent-session/agent-session-wire'
import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import type { AgentModelCatalogService } from '../../native-chat/agent-model-catalog/agent-model-catalog-service-contract'

const MODELS_PATH = '/v1/models'
/** The list changes when the plan changes; a picker opened within this window reuses it. */
const FRESH_MS = 10 * 60_000
/** After a failed request, wait this long before asking again. */
const RETRY_MS = 60_000
/** A picker waits at most this long for the first list of a key, then shows the agent's own. */
const FIRST_WAIT_MS = 5_000
const REQUEST_TIMEOUT_MS = 15_000
/** Not chat models: an agent cannot run them. */
const NOT_CHAT_MODEL = /(^|[-_.])(image|embeddings?|tts|whisper|dall-e|moderation)([-_.]|$)/i

export type ApimesModel = { id: string; label: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function parseApimesModels(body: unknown): ApimesModel[] {
  const rows = isRecord(body) ? body.data : undefined
  if (!Array.isArray(rows)) {
    return []
  }
  const seen = new Set<string>()
  const models: ApimesModel[] = []
  for (const row of rows) {
    const id = isRecord(row) && typeof row.id === 'string' ? row.id.trim() : ''
    if (!isRecord(row) || !id || seen.has(id) || NOT_CHAT_MODEL.test(id)) {
      continue
    }
    seen.add(id)
    const name = typeof row.display_name === 'string' ? row.display_name.trim() : ''
    models.push({ id, label: name || id })
  }
  return models
}

export type ApimesModelList = { current: () => Promise<ApimesModel[] | null> }

/** The signed-in key's models, cached per key; null when Mes is not signed in to APIMes. */
export function createApimesModelList(deps: {
  /** Claude Code's launch environment, where signing in writes the APIMes URL and key. */
  claudeEnv: () => Readonly<Record<string, string>> | undefined
  baseUrl?: () => string
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  now?: () => number
}): ApimesModelList {
  const now = deps.now ?? Date.now
  const request = deps.fetch ?? fetch
  let cache: { key: string; models: ApimesModel[]; expiresAt: number } | null = null
  let inflight: { key: string; done: Promise<ApimesModel[] | null> } | null = null

  const load = (baseUrl: string, key: string): Promise<ApimesModel[] | null> => {
    if (inflight?.key === key) {
      return inflight.done
    }
    const done = (async () => {
      try {
        const response = await request(`${baseUrl}${MODELS_PATH}`, {
          headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        })
        if (!response.ok) {
          throw new Error(`APIMes ${MODELS_PATH} ${response.status}`)
        }
        const models = parseApimesModels(await response.json())
        cache = { key, models, expiresAt: now() + FRESH_MS }
        return models
      } catch {
        const kept = cache?.key === key ? cache.models : []
        cache = { key, models: kept, expiresAt: now() + RETRY_MS }
        return kept
      } finally {
        inflight = null
      }
    })()
    inflight = { key, done }
    return done
  }

  return {
    async current() {
      const baseUrl = deps.baseUrl?.() ?? apimesBaseUrl()
      const key = readApimesKey(deps.claudeEnv() ?? {}, baseUrl)
      if (!key) {
        return null
      }
      const cached = cache?.key === key ? cache : null
      if (cached && now() < cached.expiresAt) {
        return cached.models
      }
      const loading = load(baseUrl, key)
      if (cached) {
        // Serve the previous list while the refresh runs.
        return cached.models
      }
      return Promise.race([
        loading,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), FIRST_WAIT_MS).unref?.())
      ])
    }
  }
}

function apimesModelOption(model: ApimesModel): AgentSessionModelOption {
  return { id: model.id, label: model.label, description: 'APIMes', isDefault: false, efforts: [] }
}

export function withApimesModelRows(
  agent: string,
  result: AgentSessionModelCatalogResult,
  models: readonly ApimesModel[] | null
): AgentSessionModelCatalogResult {
  if (!APIMES_AGENTS.includes(agent) || result.origin === 'unknown' || !models?.length) {
    return result
  }
  const listed = new Set(
    result.models.flatMap((row) => [row.id, row.resolvedModel ?? ''].map((id) => id.toLowerCase()))
  )
  const extra = models.filter((model) => !listed.has(model.id.toLowerCase()))
  return extra.length === 0
    ? result
    : { ...result, models: [...result.models, ...extra.map(apimesModelOption)] }
}

/** The catalog service, with APIMes's models after Claude Code's and Codex's own. */
export function withApimesModels<S extends Pick<AgentModelCatalogService, 'read' | 'prepareSaved'>>(
  service: S,
  list: ApimesModelList
): S {
  if (!isMesForkActive()) {
    return service
  }
  const extend = async (
    agent: string,
    result: AgentSessionModelCatalogResult
  ): Promise<AgentSessionModelCatalogResult> =>
    APIMES_AGENTS.includes(agent) && result.origin !== 'unknown'
      ? withApimesModelRows(agent, result, await list.current().catch(() => null))
      : result
  return {
    ...service,
    read: async (params) => extend(params.agent, await service.read(params)),
    prepareSaved: async (params) => extend(params.agent, await service.prepareSaved(params))
  }
}
