// APIMes fork layer (docs/apimes/FORK.md): a Claude Code, Codex, Cline or Goose chat on one of the
// official account's models (`own/<id>`, apimes-model-route.ts) launches without the APIMes routing
// signing in wrote into the agent's launch settings, so it runs on the agent's own login, the
// account upstream binds (CLAUDE_CONFIG_DIR / CODEX_HOME, Cline's and Goose's own config). Bare
// ids keep the routing, as before.
import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import { CODEX_PROVIDER_ID } from '../../../shared/apimes/apimes/apimes-agent-routing'
import {
  APIMES_ROUTING_ENV_KEYS,
  apimesModelRoute,
  routesModelPerChat,
  withoutApimesRoutingEnv,
  withProviderModel
} from '../../../shared/apimes/apimes/apimes-model-route'
import type {
  StructuredAgentLaunchBasis,
  StructuredAgentLaunchPart,
  StructuredAgentLaunchPartResolver
} from '../../runtime/agent-session/launch/structured-agent-launch-composition'
import type { CodexStructuredLaunch } from '../../codex/structured/session-lifecycle/codex-structured-session-state'

function isApimesCodexConfig(value: string | undefined): boolean {
  return (
    value === `model_provider=${CODEX_PROVIDER_ID}` ||
    (value?.startsWith(`model_providers.${CODEX_PROVIDER_ID}.`) ?? false)
  )
}

/** Codex's arguments without the `-c` overrides that point it at APIMes (apimesCodexArgs). */
export function withoutApimesCodexArgTokens(args: readonly string[]): string[] {
  const kept: string[] = []
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if ((arg === '-c' || arg === '--config') && isApimesCodexConfig(args[index + 1])) {
      index += 1
      continue
    }
    if (arg !== undefined) {
      kept.push(arg)
    }
  }
  return kept
}

function ownRouteBasis(basis: StructuredAgentLaunchBasis): StructuredAgentLaunchBasis {
  const options = basis.record.options
  return {
    ...basis,
    record: options ? { ...basis.record, options: withProviderModel(options) } : basis.record,
    launchEnv: () => withoutApimesRoutingEnv(basis.launchEnv()),
    environment: async () => withoutApimesRoutingEnv(await basis.environment())
  }
}

function ownRoutePart<L>(part: StructuredAgentLaunchPart<L>): StructuredAgentLaunchPart<L> {
  return {
    ...part,
    env: withoutApimesRoutingEnv(part.env),
    inheritedEnvToDelete: [...part.inheritedEnvToDelete, ...APIMES_ROUTING_ENV_KEYS]
  }
}

function isOwnRoute(basis: StructuredAgentLaunchBasis): boolean {
  return isApimesForkActive() && apimesModelRoute(basis.record.options?.model) === 'own'
}

/** Claude Code's, Cline's or Goose's launch part, on the official account for an `own/` model. */
export function withApimesOwnLaunchRoute<L>(
  part: StructuredAgentLaunchPartResolver<L>
): StructuredAgentLaunchPartResolver<L> {
  return async (basis, identity) =>
    isOwnRoute(basis)
      ? ownRoutePart(await part(ownRouteBasis(basis), identity))
      : part(basis, identity)
}

/** Codex's launch part, on the official account for an `own/` model: also without the APIMes
 *  provider overrides in its arguments. */
export function withApimesCodexLaunchRoute(
  part: StructuredAgentLaunchPartResolver<CodexStructuredLaunch>
): StructuredAgentLaunchPartResolver<CodexStructuredLaunch> {
  return async (basis, identity) => {
    if (!isOwnRoute(basis)) {
      return part(basis, identity)
    }
    const routed = ownRoutePart(await part(ownRouteBasis(basis), identity))
    return {
      ...routed,
      launch: { ...routed.launch, args: withoutApimesCodexArgTokens(routed.launch.args) }
    }
  }
}

/** An ACP agent's launch part: Cline's and Goose's take the official account for an `own/` model
 *  (their APIMes provider comes from the launch environment); other agents' stay as they are. */
export function withApimesAcpLaunchRoute<L>(
  agent: string,
  part: StructuredAgentLaunchPartResolver<L>
): StructuredAgentLaunchPartResolver<L> {
  return routesModelPerChat(agent) ? withApimesOwnLaunchRoute(part) : part
}
