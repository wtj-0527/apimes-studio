// APIMes fork layer (docs/apimes/FORK.md): OpenClaude (a Claude Code fork) treats ANTHROPIC_BASE_URL as a
// custom Anthropic route only when ANTHROPIC_MODEL is set too (resolveActiveRouteIdFromEnv,
// OpenClaude 0.32). Orca launches it in a terminal with no model picker, so signing in sets the
// plan's first Claude model there, unless the user set one, and records it in APIMES_MODEL;
// sign-out removes the model only while it is still the one APIMes set.
import type { AgentLaunchSettingsMutation } from '../../../shared/agent-launch/choices/agent-launch-settings'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import {
  apimesEnvRemove,
  apimesEnvSet
} from '../../../shared/apimes/apimes/apimes-agent-env-mutations'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { ApimesModel } from './apimes-model-catalog'

export const OPENCLAUDE_MODEL_ENV = 'ANTHROPIC_MODEL'
/** The model APIMes set, so sign-out can tell it from one the user chose. */
export const APIMES_MODEL_MARK_ENV = 'APIMES_MODEL'

const AGENT = 'openclaude'

export function openclaudeModelEnvSet(
  settings: GlobalSettings,
  models: readonly ApimesModel[]
): AgentLaunchSettingsMutation[] {
  const env = resolveTuiAgentLaunchEnv(AGENT, settings)
  const current = env[OPENCLAUDE_MODEL_ENV]
  const ours = current !== undefined && current === env[APIMES_MODEL_MARK_ENV]
  const offered = new Set(models.map((model) => model.id))
  // A model the user set stays; APIMes's own stays while the plan still offers it.
  if ((current && !ours) || (ours && offered.has(current))) {
    return []
  }
  const model = models.find((entry) => entry.protocol === 'messages')?.id
  if (!model) {
    return []
  }
  return [
    apimesEnvSet(AGENT, OPENCLAUDE_MODEL_ENV, model),
    apimesEnvSet(AGENT, APIMES_MODEL_MARK_ENV, model)
  ]
}

export function openclaudeModelEnvRemove(settings: GlobalSettings): AgentLaunchSettingsMutation[] {
  const env = resolveTuiAgentLaunchEnv(AGENT, settings)
  const mark = env[APIMES_MODEL_MARK_ENV]
  if (mark === undefined) {
    return []
  }
  return [
    ...(env[OPENCLAUDE_MODEL_ENV] === mark ? [apimesEnvRemove(AGENT, OPENCLAUDE_MODEL_ENV)] : []),
    apimesEnvRemove(AGENT, APIMES_MODEL_MARK_ENV)
  ]
}
