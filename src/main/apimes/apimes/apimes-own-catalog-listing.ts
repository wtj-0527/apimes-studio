// APIMes fork layer (docs/apimes/FORK.md): Claude Code's, Codex's, Cline's and Goose's own model listings
// run as their official-account chats launch (apimes-session-launch-route.ts): without the APIMes
// routing that signing in writes into their launch settings. Listed with it, the CLI sees an APIMes
// key, counts itself signed in and lists the official models even when nobody signed in to the
// official account (Cline and Goose list APIMes's provider instead of their own), so the picker's
// official group (apimes-model-catalog.ts) would offer models that cannot run there.
import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import {
  routesModelPerChat,
  withoutApimesRoutingEnv
} from '../../../shared/apimes/apimes/apimes-model-route'
import { withoutApimesCodexArgTokens } from './apimes-session-launch-route'

/** The agent's launch env overlay as its own listing reads it. */
export function ownListingEnv(env: Record<string, string>): Record<string, string> {
  return isApimesForkActive() ? withoutApimesRoutingEnv(env) : env
}

/** Codex's launch arguments as its own listing reads them: no APIMes provider overrides. */
export async function ownListingCodexArgs(args: Promise<string[]> | string[]): Promise<string[]> {
  const resolved = await args
  return isApimesForkActive() ? withoutApimesCodexArgTokens(resolved) : resolved
}

type LaunchEnvResolver = (agent: string) => Record<string, string>

/** An ACP listing's launch env: Cline's and Goose's without the APIMes routing. */
export function ownListingAcpEnv(resolve: LaunchEnvResolver): LaunchEnvResolver {
  return (agent) => (routesModelPerChat(agent) ? ownListingEnv(resolve(agent)) : resolve(agent))
}
