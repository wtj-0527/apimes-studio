// APIMes fork layer (docs/apimes/FORK.md): the model pickers. Signed in to APIMes, every agent APIMes
// routes (apimes-agent-wiring.ts) lists all of the signed-in key's models (GET /v1/models); each
// agent sends them over its own protocol and APIMes serves them there. Agents that name a model by
// its provider list their own account's models after APIMes's, each usable on its own. Signed
// out, or for an agent APIMes does not route, an agent lists its own models only where its own
// login lists them; otherwise the picker is empty and offers both sign-ins. Only the catalog
// answer changes; the agent's listing and its stored catalog stay as upstream keeps them. No
// Electron imports: the catalog may run in the orcad daemon.
import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import { apimesBaseUrl, readApimesKey } from '../../../shared/apimes/apimes/apimes-agent-routing'
import {
  apimesAgentWiring,
  apimesModelProtocol,
  isApimesPickerId,
  listsOwnModelsBesideApimes,
  type ApimesProtocol
} from '../../../shared/apimes/apimes/apimes-agent-wiring'
import type { AgentSessionModelCatalogResult } from '../../../shared/agent-session/agent-session-wire'
import type { AgentSessionModelOption } from '../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import type { AgentModelCatalogService } from '../../native-chat/agent-model-catalog/agent-model-catalog-service-contract'
import { getAgentSessionOptionCatalog } from '../../../shared/agent-session/options/agent-session-option-catalog'
import { agentPickerModelFromCatalogModel } from '../../../shared/agent-launch/picker/agent-launch-picker-catalog'

import { ownLoginMissing } from './apimes-own-sign-in'
import { ownModelId, routesModelPerChat } from '../../../shared/apimes/apimes/apimes-model-route'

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
  /** APIMes holds an APIMes key for this APIMes (signed in). */
  signedIn: () => boolean
}

/** The signed-in key's models, cached per key; null when APIMes is not signed in to APIMes. */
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

/** Claude models on APIMes take these reasoning levels (王总 12-05). */
const CLAUDE_EFFORTS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max' }
]

/** GPT models take the same levels with Codex's descriptions, plus Ultra where the agent takes it
 *  (Codex; Claude Code's --effort and Pi's --thinking stop at max). */
const GPT_EFFORTS = [
  { value: 'low', label: 'Low', description: 'Fast responses with lighter reasoning' },
  {
    value: 'medium',
    label: 'Medium',
    description: 'Balances speed and reasoning depth for everyday tasks'
  },
  { value: 'high', label: 'High', description: 'Greater reasoning depth for complex problems' },
  {
    value: 'xhigh',
    label: 'Extra high',
    description: 'Extra high reasoning depth for complex problems'
  },
  { value: 'max', label: 'Max', description: 'Maximum reasoning depth for the hardest problems' }
]
const ULTRA_EFFORT = {
  value: 'ultra',
  label: 'Ultra',
  description: 'Maximum reasoning with automatic task delegation'
}

/** Agents whose chats take no reasoning level: MiMo's ACP names a variant as a model of its own
 *  (mimo-acp-launch-spec.ts), as upstream's MiMo listing has none; Copilot offers none for a custom
 *  provider's model, Cline and Hermes none at all (ACP config options checked on 1.0.121, 3.0.76 and
 *  0.18.2). */
const NO_EFFORT_AGENTS: ReadonlySet<string> = new Set(['mimo-code', 'copilot', 'cline', 'hermes'])

function familyEfforts(agent: string, protocol: ApimesProtocol) {
  if (protocol === 'messages') {
    return CLAUDE_EFFORTS
  }
  return agent === 'codex' ? [...GPT_EFFORTS, ULTRA_EFFORT] : GPT_EFFORTS
}

/** The reasoning levels a model offers: the Claude or GPT levels for those families, else what the
 *  agent's own listing (routed to APIMes) or built-in catalog says for that id; else none. */
function effortsFor(
  agent: string,
  model: ApimesModel,
  pickerId: string,
  listing: readonly AgentSessionModelOption[]
): Pick<AgentSessionModelOption, 'efforts' | 'defaultEffort' | 'declaredDefaultEffort'> {
  if (NO_EFFORT_AGENTS.has(agent)) {
    return { efforts: [], declaredDefaultEffort: null }
  }
  if (model.protocol !== 'chat') {
    return { efforts: familyEfforts(agent, model.protocol) }
  }
  const id = pickerId.toLowerCase()
  const listed = listing.find(
    (row) => row.id.toLowerCase() === id || row.resolvedModel?.toLowerCase() === id
  )
  if (listed?.efforts.length) {
    return {
      efforts: listed.efforts,
      defaultEffort: listed.defaultEffort,
      declaredDefaultEffort: listed.declaredDefaultEffort
    }
  }
  const builtIn = getAgentSessionOptionCatalog(agent)?.models.find(
    (entry) => entry.id.toLowerCase() === id
  )
  return { efforts: builtIn ? agentPickerModelFromCatalogModel(builtIn).efforts : [] }
}

function apimesModelOption(
  agent: string,
  model: ApimesModel,
  pickerId: (id: string, protocol: ApimesProtocol) => string,
  listing: readonly AgentSessionModelOption[]
): AgentSessionModelOption {
  const id = pickerId(model.id, model.protocol)
  const { efforts, defaultEffort, declaredDefaultEffort } = effortsFor(agent, model, id, listing)
  return {
    id,
    label: model.label,
    description: APIMES_MODEL_DESCRIPTION,
    isDefault: false,
    efforts,
    ...(defaultEffort ? { defaultEffort } : {}),
    // As upstream does for a CLI that declares none: an unpicked effort shows "Default" (the
    // agent's own), never the first level as if the agent ran at it.
    declaredDefaultEffort: declaredDefaultEffort ?? defaultEffort ?? null
  }
}

/** The answer with `models` as its whole listing; status fields stay as they were. */
function withModels(
  result: AgentSessionModelCatalogResult,
  models: AgentSessionModelOption[],
  now: () => number
): AgentSessionModelCatalogResult {
  return { ...result, origin: 'probe', fetchedAt: now(), models }
}

/** The description APIMes's rows carry; the picker groups the rest under the agent's own account. */
export const APIMES_MODEL_DESCRIPTION = 'APIMes'

/** The agent's own account's models, apart from APIMes's entries in its config (王总 12-11: APIMes
 *  and the official account are independent, each usable). Only where its own login lists them. */
function ownModelRows(
  agent: string,
  result: AgentSessionModelCatalogResult,
  apimesIds: ReadonlySet<string>,
  loginMissing: boolean
): AgentSessionModelOption[] {
  if (result.origin === 'unknown' || result.unavailable || loginMissing) {
    return []
  }
  return (
    result.models
      .filter((row) => !apimesIds.has(row.id) && !isApimesPickerId(agent, row.id))
      // A row of the agent's own that says APIMes would be grouped with APIMes's.
      .map(({ description, ...row }) =>
        description && description !== APIMES_MODEL_DESCRIPTION ? { ...row, description } : row
      )
  )
}

/**
 * Signed in to APIMes, an agent APIMes routes lists every model of the plan: it sends each over
 * its own protocol and APIMes serves it there. An agent that names a model by its provider
 * (apimes-agent-wiring.ts) also lists its own account's models after them. Claude Code, Codex,
 * Cline and Goose take APIMes for a whole launch, so theirs come as `own/<id>`, which launches a
 * chat on the agent's own login (apimes-model-route.ts).
 */
export function withApimesModelRows(
  agent: string,
  result: AgentSessionModelCatalogResult,
  models: readonly ApimesModel[] | null,
  now: () => number = Date.now,
  /** The agent's own login is known to be missing even though its listing named models. */
  ownSignInGone = false
): AgentSessionModelCatalogResult {
  const wiring = apimesAgentWiring(agent)
  if (!wiring) {
    return withOwnSignInOnly(result, now)
  }
  const listing = result.origin === 'unknown' ? [] : result.models
  const apimesRows = (models ?? []).map((model) =>
    apimesModelOption(agent, model, wiring.pickerModelId, listing)
  )
  const ownRows = listsOwnModelsBesideApimes(agent)
    ? ownModelRows(agent, result, new Set(apimesRows.map((row) => row.id)), ownSignInGone)
    : routesModelPerChat(agent)
      ? // Its own ids are APIMes's too: `own/<id>` runs the chat on the agent's own login.
        ownModelRows(agent, result, new Set(), ownSignInGone).map((row) => ({
          ...row,
          id: ownModelId(row.id)
        }))
      : []
  return withModels(withoutOwnSignOut(agent, result), [...apimesRows, ...ownRows], now)
}

/** Claude Code and Codex list their own models as their official account sees them
 *  (apimes-own-catalog-listing.ts). Signed out there, they still run every APIMes model, so that
 *  sign-out only empties the official group and never reaches the chat as the agent's status. */
function withoutOwnSignOut(
  agent: string,
  result: AgentSessionModelCatalogResult
): AgentSessionModelCatalogResult {
  if (!routesModelPerChat(agent) || result.unavailable?.reason !== 'notSignedIn') {
    return result
  }
  const { unavailable: _signedOut, ...rest } = result
  return rest
}

/**
 * The agent's own models, only where its own login lists them: an agent that listed nothing yet
 * (whose picker would show built-in names) or reports it is not signed in offers no model.
 */
export function withOwnSignInOnly(
  result: AgentSessionModelCatalogResult,
  now: () => number = Date.now,
  /** The agent's own login is known to be missing even though its listing named models. */
  loginMissing = false
): AgentSessionModelCatalogResult {
  return result.origin !== 'unknown' && !result.unavailable && !loginMissing
    ? result
    : withModels(result, [], now)
}

/** The catalog service: APIMes's models for the agents it routes once signed in, else each
 *  agent's own models where its own login lists them. */
export function withApimesModels<S extends Pick<AgentModelCatalogService, 'read' | 'prepareSaved'>>(
  service: S,
  list: ApimesModelList,
  loginMissing: (agent: string) => Promise<boolean> = ownLoginMissing
): S {
  if (!isApimesForkActive()) {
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
        ? withApimesModelRows(
            params.agent,
            result,
            await list.current().catch(() => null),
            Date.now,
            listsOwnModelsBesideApimes(params.agent) && (await loginMissing(params.agent))
          )
        : withOwnSignInOnly(result, Date.now, await loginMissing(params.agent))
  return {
    ...service,
    read: async (params) => extend(params, await service.read(params)),
    prepareSaved: async (params) => extend(params, await service.prepareSaved(params))
  }
}
