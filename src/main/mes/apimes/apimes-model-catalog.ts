// Mes fork layer (docs/mes/FORK.md): the model pickers of the agents APIMes routes
// (apimes-agent-wiring.ts) list the signed-in key's models (GET /v1/models) that the agent's own
// protocol carries, after the agent's own listing: Claude Code gets the Claude models, Codex the
// GPT models, Pi all of them. APIMes converts no protocol, so no agent is offered a model it would
// have to reach through a conversion. With no listing from the agent (its CLI not installed yet),
// the picker lists the agent's built-in names and then those APIMes models. Agents APIMes does not
// route keep their own listing. Only the catalog answer changes; the agent's listing and its stored
// catalog are left as upstream keeps them. No Electron imports: the catalog may run in the orcad
// daemon.
import { isMesForkActive } from '../../../shared/branding/mes-fork-mode'
import { apimesBaseUrl, readApimesKey } from '../../../shared/mes/apimes/apimes-agent-routing'
import {
  apimesAgentWiring,
  apimesModelProtocol,
  type ApimesProtocol
} from '../../../shared/mes/apimes/apimes-agent-wiring'
import type { AgentSessionModelCatalogResult } from '../../../shared/agent-session/agent-session-wire'
import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import type { AgentModelCatalogService } from '../../native-chat/agent-model-catalog/agent-model-catalog-service-contract'
import { getAgentSessionOptionCatalog } from '../../../shared/agent-session/options/agent-session-option-catalog'
import { agentPickerModelFromCatalogModel } from '../../../shared/agent-launch/picker/agent-launch-picker-catalog'

const MODELS_PATH = '/v1/models'
/** The list changes when the plan changes; a picker opened within this window reuses it. */
const FRESH_MS = 10 * 60_000
/** After a failed request, wait this long before asking again. */
const RETRY_MS = 60_000
/** A picker waits at most this long for the first list of a key, then shows the agent's own. */
const FIRST_WAIT_MS = 5_000
const REQUEST_TIMEOUT_MS = 15_000

export type ApimesModel = { id: string; label: string; protocol: ApimesProtocol }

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
    if (!isRecord(row) || !id || seen.has(id)) {
      continue
    }
    seen.add(id)
    const name = typeof row.display_name === 'string' ? row.display_name.trim() : ''
    const owner = typeof row.owned_by === 'string' ? row.owned_by : null
    models.push({ id, label: name || id, protocol: apimesModelProtocol(owner) })
  }
  return models
}

export type ApimesModelList = {
  current: () => Promise<ApimesModel[] | null>
  /** Mes holds an APIMes key for this APIMes (signed in). */
  signedIn: () => boolean
}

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
    signedIn: () =>
      Boolean(readApimesKey(deps.claudeEnv() ?? {}, deps.baseUrl?.() ?? apimesBaseUrl())),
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

function apimesModelOption(model: ApimesModel, pickerId: (id: string) => string) {
  const option: AgentSessionModelOption = {
    id: pickerId(model.id),
    label: model.label,
    description: 'APIMes',
    isDefault: false,
    efforts: []
  }
  return option
}

/** The agent's built-in model names (Fable, Opus, … for Claude Code), as rows naming no default. */
function builtInModelRows(agent: string): AgentSessionModelOption[] {
  const catalog = getAgentSessionOptionCatalog(agent)
  return (catalog?.models ?? []).map((model) => ({
    ...agentPickerModelFromCatalogModel(model),
    isDefault: false
  }))
}

export function withApimesModelRows(
  agent: string,
  result: AgentSessionModelCatalogResult,
  models: readonly ApimesModel[] | null,
  now: () => number = Date.now
): AgentSessionModelCatalogResult {
  const wiring = apimesAgentWiring(agent)
  if (!wiring) {
    return result
  }
  const carried = (models ?? []).filter((model) => wiring.protocols.includes(model.protocol))
  if (!carried.length) {
    return result
  }
  const toOption = (model: ApimesModel) => apimesModelOption(model, wiring.pickerModelId)
  if (result.origin === 'unknown') {
    // No listing from the agent's CLI (not installed yet, or still listing): the picker would
    // offer only the built-in names. APIMes's list stands in, after those names; no row is the
    // default, so nothing guesses the model a chat launches with. Status fields stay as they were.
    const builtIn = builtInModelRows(agent)
    return {
      ...result,
      origin: 'probe',
      fetchedAt: now(),
      models: [...builtIn, ...unlisted(builtIn, carried, wiring.pickerModelId).map(toOption)]
    }
  }
  const extra = unlisted(result.models, carried, wiring.pickerModelId)
  return extra.length === 0
    ? result
    : { ...result, models: [...result.models, ...extra.map(toOption)] }
}

function unlisted(
  rows: readonly AgentSessionModelOption[],
  models: readonly ApimesModel[],
  pickerId: (id: string) => string
): readonly ApimesModel[] {
  const listed = new Set(
    rows.flatMap((row) => [row.id, row.resolvedModel ?? ''].map((id) => id.toLowerCase()))
  )
  return models.filter((model) => !listed.has(pickerId(model.id).toLowerCase()))
}

/**
 * Before signing in to APIMes the picker offers no model: the agent's own listing (its account's
 * models) is not what Mes runs, and every model comes with the APIMes sign-in. Status fields stay.
 */
export function withoutModelsSignedOut(
  result: AgentSessionModelCatalogResult,
  now: () => number = Date.now
): AgentSessionModelCatalogResult {
  return { ...result, origin: 'probe', fetchedAt: now(), models: [] }
}

/** The catalog service, with APIMes's models after every agent's own; none before APIMes sign-in. */
export function withApimesModels<S extends Pick<AgentModelCatalogService, 'read' | 'prepareSaved'>>(
  service: S,
  list: ApimesModelList
): S {
  if (!isMesForkActive()) {
    return service
  }
  const extend = async (
    params: { agent: string; verifiedOnly?: boolean },
    result: AgentSessionModelCatalogResult
  ): Promise<AgentSessionModelCatalogResult> =>
    // A verified-only read asks what the agent itself listed; APIMes's rows prove nothing there.
    params.verifiedOnly && result.origin === 'unknown'
      ? result
      : list.signedIn()
        ? withApimesModelRows(params.agent, result, await list.current().catch(() => null))
        : withoutModelsSignedOut(result)
  return {
    ...service,
    read: async (params) => extend(params, await service.read(params)),
    prepareSaved: async (params) => extend(params, await service.prepareSaved(params))
  }
}
