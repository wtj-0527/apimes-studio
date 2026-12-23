// APIMes fork layer (docs/apimes/FORK.md): a chat on Claude Code or Codex reaches the agent with its
// model as the CLI knows it, and its running child names the account route it launched on
// (apimes-model-route.ts). The adapter router applies these at its one door to the agents.
import type { AgentSessionLaunchAccountProof } from '../../runtime/agent-session/ownership/agent-session-owner-proof'
import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import {
  acquireSessionRoute,
  type SessionRoute
} from '../../native-chat/agent-session-wire/providers/structured-agent-session-acquisition-route'
import type { StructuredAgentRegistration } from '../../native-chat/agent-session-wire/providers/structured-agent-registry'
import type {
  StructuredAgentSessionAcquireInput,
  StructuredAgentSessionAdapter
} from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import {
  apimesRouteAccountKey,
  routesModelPerChat,
  withProviderModel
} from '../../../shared/apimes/apimes/apimes-model-route'

function routed(agent: string | undefined): boolean {
  return agent !== undefined && isApimesForkActive() && routesModelPerChat(agent)
}

/** An input whose `options` or `executionOptions` carry the agent's model id. */
export function withApimesProviderModels<
  T extends {
    readonly options?: { readonly model?: string }
    readonly executionOptions?: { readonly model?: string }
  }
>(input: T): T {
  if (!isApimesForkActive()) {
    return input
  }
  const options = input.options && withProviderModel(input.options)
  const executionOptions = input.executionOptions && withProviderModel(input.executionOptions)
  return options === input.options && executionOptions === input.executionOptions
    ? input
    : {
        ...input,
        ...(options ? { options } : {}),
        ...(executionOptions ? { executionOptions } : {})
      }
}

/** A live write of the model option, as the agent's CLI knows the id. */
export function withApimesProviderOptionValue<T extends { key: string; value: string }>(
  input: T
): T {
  if (!isApimesForkActive() || input.key !== 'model') {
    return input
  }
  const { model } = withProviderModel({ model: input.value })
  return model === undefined || model === input.value ? input : { ...input, value: model }
}

/** The acquisition with the route it launched on as its account key, where the agent names none.
 *  A reattached process without route proof must recycle when idle before another send. */
export function withApimesRouteAccount<
  A extends {
    readonly accountKey?: string
    readonly launchAccount?: AgentSessionLaunchAccountProof
  }
>(agent: string, model: string | undefined, acquired: A): A {
  if (!routed(agent) || acquired.accountKey !== undefined) {
    return acquired
  }
  const proof = acquired.launchAccount
  if (proof?.kind === 'kept') {
    const keptAccountKey = proof.keptAccountKey ?? 'apimes-route:unverified'
    return {
      ...acquired,
      accountKey: keptAccountKey,
      launchAccount: { ...proof, keptAccountKey }
    }
  }
  return { ...acquired, accountKey: apimesRouteAccountKey(model) }
}

/** The account key a start of this chat would record now: its saved model's route. */
export function apimesRouteLaunchAccountKey(
  agent: string | undefined,
  model: string | undefined
): string | null {
  return routed(agent) ? apimesRouteAccountKey(model) : null
}

/** What the live child reports, in the picker's ids: its model is the saved official-account
 *  model the agent runs under its bare id, so the picker marks that row, not APIMes's. */
export function withApimesRouteCurrent<R extends { readonly current: { readonly model?: string } }>(
  agent: string | undefined,
  savedModel: string | undefined,
  result: R
): R {
  if (!routed(agent) || savedModel === undefined || savedModel === result.current.model) {
    return result
  }
  const bare = withProviderModel({ model: savedModel }).model
  return bare !== savedModel && result.current.model === bare
    ? { ...result, current: { ...result.current, model: savedModel } }
    : result
}

/** The router's start of a chat: the agent gets its model as its CLI knows it, and the child
 *  names the account route it launched on. */
export async function routedAcquisition<
  I extends {
    readonly identity: { readonly agent: string }
    readonly options?: { readonly model?: string }
  },
  A extends {
    readonly accountKey?: string
    readonly launchAccount?: AgentSessionLaunchAccountProof
  }
>(input: I, acquire: (input: I) => Promise<A>): Promise<A> {
  return withApimesRouteAccount(
    input.identity.agent,
    input.options?.model,
    await acquire(withApimesProviderModels(input))
  )
}

/** The adapter router's hooks (structured-agent-session-adapter-router.ts), over its routes and
 *  each chat's saved model (the host assembly hands that lookup over with `useSavedModel`). */
export function apimesRouterRoutes(routes: Map<string, SessionRoute>) {
  let savedModel: (sessionId: string) => string | undefined = () => undefined
  const liveAgent = (sessionId: string): string | undefined => {
    const route = routes.get(sessionId)
    return route?.state === 'live' ? route.registration.definition.agent : undefined
  }
  return {
    useSavedModel: (lookup: (sessionId: string) => string | undefined): void => {
      savedModel = lookup
    },
    acquire: (
      input: StructuredAgentSessionAcquireInput,
      registration: StructuredAgentRegistration,
      closed: () => boolean
    ) =>
      routedAcquisition(input, (routed) =>
        acquireSessionRoute(routed, registration, routes, closed)
      ),
    models: withApimesProviderModels,
    dispatch: (
      owner: StructuredAgentSessionAdapter,
      input: Parameters<StructuredAgentSessionAdapter['dispatch']>[0]
    ) => owner.dispatch(withApimesProviderModels(input)),
    option: (
      owner: StructuredAgentSessionAdapter,
      input: Parameters<StructuredAgentSessionAdapter['setOption']>[0]
    ) => owner.setOption(withApimesProviderOptionValue(input)),
    launchKey: (sessionId: string) =>
      apimesRouteLaunchAccountKey(liveAgent(sessionId), savedModel(sessionId)),
    current: <R extends { readonly current: { readonly model?: string } }>(
      sessionId: string,
      read: R
    ): R => withApimesRouteCurrent(liveAgent(sessionId), savedModel(sessionId), read)
  }
}
