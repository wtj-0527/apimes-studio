// APIMes fork layer (docs/apimes/FORK.md): which agents APIMes Studio routes to APIMes. Every routed
// agent offers every model of the signed-in plan and sends it over its own client protocol (Claude
// Code over Messages, Codex over Responses); APIMes's endpoints serve any model in each protocol.
// Pi picks the API per model, so each model goes out in its family's protocol (Claude models over
// Messages, GPT models over Responses, the rest over Chat Completions). Agents not listed here keep
// running on their own provider login; APIMes adds nothing to their pickers.
import type { TuiAgent } from '../../agent-launch/catalog/tui-agent'

export type ApimesProtocol = 'messages' | 'responses' | 'chat'

/** The protocol a model is served over, from GET /v1/models `owned_by`. */
export function apimesModelProtocol(ownedBy: string | null | undefined): ApimesProtocol {
  const owner = ownedBy?.trim().toLowerCase() ?? ''
  if (owner === 'anthropic') {
    return 'messages'
  }
  return owner === 'openai' ? 'responses' : 'chat'
}

export type ApimesAgentWiring = {
  /** The id the agent's model picker passes to its CLI (Pi wants `provider/id`). */
  pickerModelId: (modelId: string, protocol: ApimesProtocol) => string
}

const asIs = (modelId: string): string => modelId

/** The provider id APIMes's entries carry in each agent's config (Pi, OMP, OpenCode, CodeBuddy). */
export const PI_APIMES_PROVIDER = 'apimes'

/** Grok selects a custom model by its `[model.<key>]` table key (apimes-agent-config-files.ts). */
export const GROK_APIMES_PREFIX = 'apimes-'

const providerScoped = (modelId: string): string => `${PI_APIMES_PROVIDER}/${modelId}`

/** Copilot's providers.json and DSH's pi-ai routes give each provider one API, so APIMes is one
 *  provider per protocol there; their pickers name a model `<provider>/<id>`
 *  (apimes-agent-config-files-copilot.ts, apimes-dsh-overlay.ts). */
export const APIMES_PROTOCOL_PROVIDERS: Readonly<Record<ApimesProtocol, string>> = {
  chat: PI_APIMES_PROVIDER,
  responses: `${PI_APIMES_PROVIDER}-responses`,
  messages: `${PI_APIMES_PROVIDER}-messages`
}

const protocolScoped = (modelId: string, protocol: ApimesProtocol): string =>
  `${APIMES_PROTOCOL_PROVIDERS[protocol]}/${modelId}`

export const APIMES_AGENT_WIRING: Readonly<Partial<Record<string, ApimesAgentWiring>>> = {
  claude: { pickerModelId: asIs },
  'claude-agent-teams': { pickerModelId: asIs },
  codex: { pickerModelId: asIs },
  // Cline's ACP takes any model id over its openai-compatible provider (apimes-cline-config.ts).
  cline: { pickerModelId: asIs },
  // Goose's ACP lists its custom_apimes provider's models by id (apimes-goose-config.ts).
  goose: { pickerModelId: asIs },
  // Hermes's ACP resolves `custom:<endpoint>:<id>` to a named endpoint (apimes-hermes-config.ts).
  hermes: { pickerModelId: (modelId) => `custom:${PI_APIMES_PROVIDER}:${modelId}` },
  // These name a model by the provider APIMes's config entry declares.
  pi: { pickerModelId: providerScoped },
  omp: { pickerModelId: providerScoped },
  opencode: { pickerModelId: providerScoped },
  opencode2: { pickerModelId: providerScoped },
  // OpenCode forks: the same `apimes` provider in their own inline config variable.
  kilo: { pickerModelId: providerScoped },
  'mimo-code': { pickerModelId: providerScoped },
  codebuddy: { pickerModelId: providerScoped },
  grok: { pickerModelId: (modelId) => `${GROK_APIMES_PREFIX}${modelId}` },
  // Kimi lists the `apimes/<id>` aliases of its config.toml (apimes-agent-config-files-more.ts).
  kimi: { pickerModelId: providerScoped },
  copilot: { pickerModelId: protocolScoped },
  // DSH lists `["<provider>","<id>"]`; its dialect resolves `<provider>/<id>` to that tuple.
  dsh: { pickerModelId: protocolScoped },
  // Qwen's ACP picker names a configured model `<id>(<authType>)`; Claude models are Anthropic's.
  'qwen-code': {
    pickerModelId: (modelId, protocol) =>
      `${modelId}(${protocol === 'messages' ? 'anthropic' : 'openai'})`
  }
}

/** Agents that name a model by its provider (`apimes/<id>`, `["apimes-responses","<id>"]`,
 *  `custom:apimes:<id>`, `apimes-<id>`), so APIMes's models and the agent's own account's models
 *  run side by side in one session: the picked id alone says which account serves it. Qwen Code
 *  lists every configured model as `<id>(<authType>)` and switches the auth type with the model
 *  (acpAgent buildSelectableModelOptions, 0.29), so its own (Qwen 会员, ModelStudio, OAuth) run
 *  beside APIMes's. Claude Code, Codex, Cline and Goose take APIMes for the whole launch; theirs
 *  come as `own/<id>` (apimes-model-route.ts). */
const OWN_MODELS_BESIDE_APIMES: ReadonlySet<string> = new Set([
  'pi',
  'omp',
  'opencode',
  'opencode2',
  'kilo',
  'mimo-code',
  'codebuddy',
  'kimi',
  'copilot',
  'dsh',
  'hermes',
  'grok',
  'qwen-code'
])

export function listsOwnModelsBesideApimes(agent: string): boolean {
  return OWN_MODELS_BESIDE_APIMES.has(agent)
}

const APIMES_PROVIDER_IDS: ReadonlySet<string> = new Set(Object.values(APIMES_PROTOCOL_PROVIDERS))

/** The provider a picker id names: DSH's `["<provider>","<id>"]`, Hermes's
 *  `custom:<provider>:<id>`, else `<provider>/<id>`; null when it names none. */
function pickerParts(id: string): [string, unknown] | null {
  if (id.startsWith('[')) {
    try {
      const tuple: unknown = JSON.parse(id)
      return Array.isArray(tuple) && typeof tuple[0] === 'string' ? [tuple[0], tuple[1]] : null
    } catch {
      return null
    }
  }
  const custom = /^custom:([^:]+):/.exec(id)
  if (custom) {
    return [custom[1] ?? '', id.slice(custom[0].length)]
  }
  const slash = id.indexOf('/')
  return slash > 0 ? [id.slice(0, slash), id.slice(slash + 1)] : null
}

/** Whether a row of the agent's own listing is one of APIMes's entries (its config names them). */
export function isApimesPickerId(agent: string, id: string): boolean {
  if (agent === 'grok' && id.startsWith(GROK_APIMES_PREFIX)) {
    return true
  }
  const provider = pickerParts(id)?.[0] ?? null
  return provider !== null && APIMES_PROVIDER_IDS.has(provider)
}

export function apimesFavoriteModelId(agent: string, id: string): string {
  const picker = apimesAgentWiring(agent)?.pickerModelId
  if (!picker || picker === asIs) {
    return id
  }
  if (agent === 'qwen-code') {
    return id.replace(/\((anthropic|openai)\)$/, '') || id
  }
  if (agent === 'grok' && id.startsWith(GROK_APIMES_PREFIX)) {
    return id.slice(GROK_APIMES_PREFIX.length) || id
  }
  const parts = pickerParts(id)
  return parts &&
    APIMES_PROVIDER_IDS.has(parts[0]) &&
    typeof parts[1] === 'string' &&
    /^.+$/.test(parts[1])
    ? parts[1]
    : id
}

export function apimesAgentWiring(agent: string): ApimesAgentWiring | null {
  return Object.hasOwn(APIMES_AGENT_WIRING, agent) ? (APIMES_AGENT_WIRING[agent] ?? null) : null
}

/** Agents whose Anthropic environment carries the APIMes URL and key. */
export const APIMES_ANTHROPIC_ENV_AGENTS: readonly TuiAgent[] = [
  'claude',
  'claude-agent-teams',
  // OpenClaude (a Claude Code fork, terminal only) takes the same variables, plus ANTHROPIC_MODEL
  // (apimes-openclaude-model.ts), which it needs to treat the URL as a custom Anthropic route.
  'openclaude'
]

/** Agents whose APIMes config reads the key from APIMES_KEY (Codex's provider, the config
 *  files of apimes-agent-config-files.ts and apimes-pi-models.ts, OpenCode's inline config). */
export const APIMES_KEY_ENV_AGENTS: readonly TuiAgent[] = [
  'codex',
  'pi',
  'omp',
  'grok',
  'codebuddy',
  'opencode',
  'opencode2',
  'kilo',
  'mimo-code',
  'kimi',
  'qwen-code',
  'command-code',
  'copilot',
  'goose',
  'hermes',
  'dsh'
]

/** OpenCode and its forks take APIMes's provider inline, each in its own config variable, which
 *  they load last as one more config layer, trusted for `{env:…}` (apimes-opencode-config.ts). */
export const APIMES_OPENCODE_AGENTS: Readonly<Partial<Record<TuiAgent, string>>> = {
  opencode: 'OPENCODE_CONFIG_CONTENT',
  opencode2: 'OPENCODE_CONFIG_CONTENT',
  kilo: 'KILO_CONFIG_CONTENT',
  'mimo-code': 'MIMOCODE_CONFIG_CONTENT'
}
