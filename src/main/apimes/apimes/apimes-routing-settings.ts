// APIMes fork layer (see docs/apimes/FORK.md and shared/apimes/apimes/apimes-agent-wiring.ts).
// Writes or removes the APIMes routing in Orca's per-agent launch settings: Claude Code's
// Anthropic environment, Codex's provider arguments, APIMES_KEY for every agent whose APIMes
// config reads it, and OpenCode's inline config. The user's own settings stay as they were.
import {
  agentLaunchSettingsMutationUpdates,
  projectAgentLaunchSettings,
  type AgentLaunchSettingsMutation
} from '../../../shared/agent-launch/choices/agent-launch-settings'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import {
  apimesBaseUrl,
  CLAUDE_BASE_URL_ENV,
  CLAUDE_TOKEN_ENV,
  APIMES_KEY_ENV,
  apimesKeyHint,
  readApimesKey,
  withApimesCodexArgs,
  withoutApimesCodexArgs,
  type ApimesStatus
} from '../../../shared/apimes/apimes/apimes-agent-routing'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import {
  APIMES_ANTHROPIC_ENV_AGENTS,
  APIMES_KEY_ENV_AGENTS
} from '../../../shared/apimes/apimes/apimes-agent-wiring'
import {
  apimesEnvRemove as envRemove,
  apimesEnvSet as envSet
} from '../../../shared/apimes/apimes/apimes-agent-env-mutations'
import { opencodeApimesEnvRemove } from './apimes-opencode-config'
import { openclaudeModelEnvRemove } from './apimes-openclaude-model'
import { clineApimesEnvRemove } from './apimes-cline-config'
import { gooseApimesEnvRemove } from './apimes-goose-config'

export type ApimesSettingsStore = {
  getSettings: () => GlobalSettings
  updateSettings: (
    updates: Partial<GlobalSettings>,
    options?: { notifyListeners?: boolean }
  ) => GlobalSettings
}

export function apimesStatus(settings: GlobalSettings, baseUrl = apimesBaseUrl()): ApimesStatus {
  const key = readApimesKey(resolveTuiAgentLaunchEnv('claude', settings), baseUrl)
  const codexArgs = currentUserArgs(settings, 'codex')
  return {
    connected: key !== null,
    baseUrl,
    keyHint: key ? apimesKeyHint(key) : null,
    codexRouted: codexArgs !== withoutApimesCodexArgs(codexArgs)
  }
}

export function currentUserArgs(settings: GlobalSettings, agent: 'codex'): string {
  const projected = projectAgentLaunchSettings(settings, process.platform)
  return (
    projected.agentChoices?.userArgs[agent] ??
    projected.agentPermission?.userArgs[agent] ??
    projected.agentDefaultArgs[agent] ??
    ''
  )
}

/** The mutation Orca's own Arguments field would send on this host for the user's text. */
export function userArgsMutation(
  settings: GlobalSettings,
  value: string
): AgentLaunchSettingsMutation {
  const projected = projectAgentLaunchSettings(settings, process.platform)
  if (projected.agentChoices) {
    return { type: 'launch-choices', agent: 'codex', userArgs: value }
  }
  if (projected.agentPermission) {
    return { type: 'user-arguments', agent: 'codex', value }
  }
  return { type: 'arguments', agent: 'codex', value }
}

export function applyMutations(
  store: ApimesSettingsStore,
  mutations: (settings: GlobalSettings) => AgentLaunchSettingsMutation[]
): GlobalSettings {
  for (const mutation of mutations(store.getSettings())) {
    store.updateSettings(
      agentLaunchSettingsMutationUpdates(store.getSettings(), mutation, process.platform),
      { notifyListeners: true }
    )
  }
  return store.getSettings()
}

/** Routes the wired agents (apimes-agent-wiring.ts) through APIMes with `apiKey`. */
export function connectApimes(
  store: ApimesSettingsStore,
  apiKey: string,
  baseUrl = apimesBaseUrl()
): ApimesStatus {
  const key = apiKey.trim()
  if (!key) {
    throw new Error('The APIMes key is empty.')
  }
  const settings = applyMutations(store, (current) => [
    ...APIMES_ANTHROPIC_ENV_AGENTS.flatMap((agent) => [
      envSet(agent, CLAUDE_BASE_URL_ENV, baseUrl),
      envSet(agent, CLAUDE_TOKEN_ENV, key)
    ]),
    ...APIMES_KEY_ENV_AGENTS.map((agent) => envSet(agent, APIMES_KEY_ENV, key)),
    userArgsMutation(current, withApimesCodexArgs(currentUserArgs(current, 'codex'), baseUrl))
  ])
  return apimesStatus(settings, baseUrl)
}

/** Removes the APIMes routing and key; the user's own launch settings stay as they were. */
export function disconnectApimes(
  store: ApimesSettingsStore,
  baseUrl = apimesBaseUrl()
): ApimesStatus {
  const settings = applyMutations(store, (current) => {
    const routed = (agent: string) =>
      readApimesKey(resolveTuiAgentLaunchEnv(agent, current), baseUrl) !== null
    const keyed = (agent: string) => APIMES_KEY_ENV in resolveTuiAgentLaunchEnv(agent, current)
    const codexArgs = currentUserArgs(current, 'codex')
    const ownCodexArgs = withoutApimesCodexArgs(codexArgs)
    return [
      ...APIMES_ANTHROPIC_ENV_AGENTS.filter(routed).flatMap((agent) => [
        envRemove(agent, CLAUDE_BASE_URL_ENV),
        envRemove(agent, CLAUDE_TOKEN_ENV)
      ]),
      ...APIMES_KEY_ENV_AGENTS.filter(keyed).map((agent) => envRemove(agent, APIMES_KEY_ENV)),
      ...opencodeApimesEnvRemove(current),
      ...openclaudeModelEnvRemove(current),
      ...clineApimesEnvRemove(current),
      ...gooseApimesEnvRemove(current),
      ...(ownCodexArgs !== codexArgs ? [userArgsMutation(current, ownCodexArgs)] : [])
    ]
  })
  return apimesStatus(settings, baseUrl)
}
