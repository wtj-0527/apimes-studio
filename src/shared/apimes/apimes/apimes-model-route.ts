// APIMes fork layer (docs/apimes/FORK.md): which account serves a chat's model. Signed in to APIMes,
// Claude Code, Codex, Cline and Goose take APIMes for the whole launch (apimes-routing-settings.ts,
// apimes-cline-config.ts, apimes-goose-config.ts), and their
// own official models share ids with APIMes's (claude-opus-5-5 is both). So the picker names the
// official account's models `own/<id>` (apimes-model-catalog.ts); a chat on one of them launches
// without the APIMes routing and on the agent's own login, and the id loses its prefix before the
// agent sees it. Bare ids stay on APIMes, as every chat before this did (王总 12-11: APIMes and the
// official account are independent, each usable).

import {
  APIMES_KEY_ENV,
  CLAUDE_BASE_URL_ENV,
  CLAUDE_TOKEN_ENV,
  withApimesCodexImageTool,
  withoutApimesCodexArgs
} from './apimes-agent-routing'
import { isApimesForkActive } from '../../branding/apimes-fork-mode'

export const OWN_MODEL_PREFIX = 'own/'

export type ApimesModelRoute = 'apimes' | 'own'

/** Agents that take APIMes for a whole launch and so pick the account per chat by model id:
 *  Claude Code and Codex, and Cline and Goose, whose ACP takes APIMes's provider from their launch
 *  environment (apimes-cline-config.ts, apimes-goose-config.ts). */
const ROUTED_PER_CHAT: ReadonlySet<string> = new Set([
  'claude',
  'claude-agent-teams',
  'codex',
  'cline',
  'goose'
])

export function routesModelPerChat(agent: string): boolean {
  return ROUTED_PER_CHAT.has(agent)
}

export function ownModelId(id: string): string {
  return `${OWN_MODEL_PREFIX}${id}`
}

export function apimesModelRoute(model: string | null | undefined): ApimesModelRoute {
  return typeof model === 'string' && model.startsWith(OWN_MODEL_PREFIX) ? 'own' : 'apimes'
}

/** The id the agent's CLI knows. */
export function providerModelId(model: string): string {
  return model.startsWith(OWN_MODEL_PREFIX) ? model.slice(OWN_MODEL_PREFIX.length) : model
}

/** Options with their model as the agent's CLI knows it; the same object when nothing changes. */
export function withProviderModel<T extends { readonly model?: string }>(options: T): T {
  const model = options.model
  return model === undefined || apimesModelRoute(model) === 'apimes'
    ? options
    : { ...options, model: providerModelId(model) }
}

/** A child's account key for its route: upstream retires an idle child whose key differs from the
 *  one its next start would record, and that start resumes the conversation (the account-switch
 *  path), so a pick across the two groups relaunches the agent on the other account. */
export function apimesRouteAccountKey(model: string | null | undefined): string {
  return `apimes-route:${apimesModelRoute(model)}`
}

/** The variables APIMes routing sets for every agent; an official-account launch also strips any
 *  it inherits. */
export const APIMES_ROUTING_ENV_KEYS: readonly string[] = [
  CLAUDE_BASE_URL_ENV,
  CLAUDE_TOKEN_ENV,
  APIMES_KEY_ENV
]

/** Cline's APIMes provider (apimes-cline-config.ts): its settings file sits beside Cline's own. */
const CLINE_APIMES_ENV_KEYS = ['CLINE_PROVIDER', 'CLINE_API_KEY', 'CLINE_PROVIDER_SETTINGS_PATH']
const CLINE_APIMES_SETTINGS_FILE = 'apimes-providers.json'
/** Goose's APIMes provider (apimes-goose-config.ts) and the model it starts on. */
const GOOSE_APIMES_ENV_KEYS = ['GOOSE_PROVIDER', 'GOOSE_MODEL']
const GOOSE_APIMES_PROVIDER = 'custom_apimes'

/** The variables of `env` that route the agent to APIMes. Cline's and Goose's count only while
 *  they name APIMes's provider, so a provider the user set there stays. */
export function apimesRoutingEnvKeys(env: Readonly<Record<string, string>>): string[] {
  const settings = env.CLINE_PROVIDER_SETTINGS_PATH?.replaceAll('\\', '/') ?? ''
  return [
    ...APIMES_ROUTING_ENV_KEYS,
    ...(settings.endsWith(`/${CLINE_APIMES_SETTINGS_FILE}`) ? CLINE_APIMES_ENV_KEYS : []),
    ...(env.GOOSE_PROVIDER === GOOSE_APIMES_PROVIDER ? GOOSE_APIMES_ENV_KEYS : [])
  ]
}

export function withoutApimesRoutingEnv(
  env: Readonly<Record<string, string>>
): Record<string, string> {
  const routing = new Set(apimesRoutingEnvKeys(env))
  return Object.fromEntries(Object.entries(env).filter(([key]) => !routing.has(key)))
}

/** A terminal launch of an `own/` model: the CLI gets the bare id, and neither the APIMes env nor
 *  Codex's APIMes provider flags. Codex arguments saved outside the settings (an automation, an
 *  older paired client) get the current flags. Other launches are returned as they are. */
export function withApimesTerminalRoute<
  T extends { readonly agentEnv: Record<string, string>; readonly agentArgs: string | null }
>(agent: string, model: unknown, plan: T): T {
  if (!isApimesForkActive() || !routesModelPerChat(agent)) {
    return plan
  }
  if (typeof model !== 'string' || apimesModelRoute(model) !== 'own') {
    const agentArgs =
      agent === 'codex' && plan.agentArgs
        ? withApimesCodexImageTool(plan.agentArgs)
        : plan.agentArgs
    return agentArgs === plan.agentArgs ? plan : { ...plan, agentArgs }
  }
  return {
    ...plan,
    agentEnv: withoutApimesRoutingEnv(plan.agentEnv),
    agentArgs: plan.agentArgs === null ? null : withoutApimesCodexArgs(plan.agentArgs)
  }
}

/** A terminal's session options with the model as the CLI knows it (`--model <id>`). */
export function withProviderSessionModel(
  options: Readonly<Record<string, string | boolean>> | undefined
): Readonly<Record<string, string | boolean>> | undefined {
  const model = options?.model
  return options && typeof model === 'string' && apimesModelRoute(model) === 'own'
    ? { ...options, model: providerModelId(model) }
    : options
}
