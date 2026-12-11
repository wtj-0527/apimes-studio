// Mes fork layer (docs/mes/FORK.md): which account serves a chat's model. Signed in to APIMes,
// Claude Code and Codex take APIMes for the whole launch (apimes-routing-settings.ts), and their
// own official models share ids with APIMes's (claude-opus-5-5 is both). So the picker names the
// official account's models `own/<id>` (apimes-model-catalog.ts); a chat on one of them launches
// without the APIMes routing and on the agent's own login, and the id loses its prefix before the
// agent sees it. Bare ids stay on APIMes, as every chat before this did (王总 12-11: APIMes and the
// official account are independent, each usable).

import {
  APIMES_KEY_ENV,
  CLAUDE_BASE_URL_ENV,
  CLAUDE_TOKEN_ENV,
  withoutApimesCodexArgs
} from './apimes-agent-routing'
import { isMesForkActive } from '../../branding/mes-fork-mode'

export const OWN_MODEL_PREFIX = 'own/'

export type ApimesModelRoute = 'apimes' | 'own'

/** Agents that take APIMes for a whole launch and so pick the account per chat by model id. */
const ROUTED_PER_CHAT: ReadonlySet<string> = new Set(['claude', 'claude-agent-teams', 'codex'])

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

/** The variables APIMes routing sets; an official-account launch also strips any it inherits. */
export const APIMES_ROUTING_ENV_KEYS: readonly string[] = [
  CLAUDE_BASE_URL_ENV,
  CLAUDE_TOKEN_ENV,
  APIMES_KEY_ENV
]

export function withoutApimesRoutingEnv(
  env: Readonly<Record<string, string>>
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter(([key]) => !APIMES_ROUTING_ENV_KEYS.includes(key))
  )
}

/** A terminal launch of an `own/` model: the CLI gets the bare id, and neither the APIMes env nor
 *  Codex's APIMes provider flags. Other launches are returned as they are. */
export function withApimesTerminalRoute<
  T extends { readonly agentEnv: Record<string, string>; readonly agentArgs: string | null }
>(agent: string, model: unknown, plan: T): T {
  if (
    !isMesForkActive() ||
    !routesModelPerChat(agent) ||
    typeof model !== 'string' ||
    apimesModelRoute(model) !== 'own'
  ) {
    return plan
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
