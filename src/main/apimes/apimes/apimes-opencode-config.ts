// APIMes fork layer (docs/apimes/FORK.md): routes OpenCode (and OpenCode 2, and its forks Kilo and MiMo
// Code) to APIMes without touching the user's config file. OpenCode loads OPENCODE_CONFIG_CONTENT
// (Kilo KILO_CONFIG_CONTENT, MiMo MIMOCODE_CONFIG_CONTENT) last, as one more config layer,
// so signing in puts an `apimes` provider there in OpenCode's launch environment. The provider
// speaks OpenAI Responses (@ai-sdk/openai) for every model; APIMes serves each one there. The key
// stays out of the value: `{env:APIMES_KEY}` reads it from the same launch environment.
import { APIMES_KEY_ENV, trimBaseUrl } from '../../../shared/apimes/apimes/apimes-agent-routing'
import {
  APIMES_OPENCODE_AGENTS,
  PI_APIMES_PROVIDER
} from '../../../shared/apimes/apimes/apimes-agent-wiring'
import {
  apimesEnvRemove,
  apimesEnvSet
} from '../../../shared/apimes/apimes/apimes-agent-env-mutations'
import type { AgentLaunchSettingsMutation } from '../../../shared/agent-launch/choices/agent-launch-settings'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { ApimesModel } from './apimes-model-catalog'
import { isTuiAgent } from '../../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'

export const OPENCODE_CONFIG_CONTENT_ENV = 'OPENCODE_CONFIG_CONTENT'

export function opencodeApimesConfig(baseUrl: string, models: readonly ApimesModel[]): string {
  return JSON.stringify({
    $schema: 'https://opencode.ai/config.json',
    provider: {
      [PI_APIMES_PROVIDER]: {
        npm: '@ai-sdk/openai',
        name: 'APIMes',
        options: {
          baseURL: `${trimBaseUrl(baseUrl)}/v1`,
          apiKey: `{env:${APIMES_KEY_ENV}}`
        },
        models: Object.fromEntries(
          models.map((model) => [
            model.id,
            {
              name: model.label,
              attachment: true,
              modalities: { input: ['text', 'image'], output: ['text'] }
            }
          ])
        )
      }
    }
  })
}

/** Whether an OPENCODE_CONFIG_CONTENT value is the one signing in wrote (and sign-out removes). */
export function isOpencodeApimesConfig(value: string | undefined): boolean {
  if (!value) {
    return false
  }
  try {
    const parsed: unknown = JSON.parse(value)
    const provider: unknown =
      typeof parsed === 'object' && parsed !== null && 'provider' in parsed
        ? parsed.provider
        : undefined
    return (
      typeof provider === 'object' &&
      provider !== null &&
      Object.hasOwn(provider, PI_APIMES_PROVIDER)
    )
  } catch {
    return false
  }
}

/** The agents taking APIMes's inline config, each with its variable. */
function inlineConfigAgents(): [TuiAgent, string][] {
  return Object.entries(APIMES_OPENCODE_AGENTS).flatMap(([agent, variable]) =>
    variable && isTuiAgent(agent) ? [[agent, variable]] : []
  )
}

/** Sets `value` for each OpenCode agent whose launch environment holds anything else. */
export function opencodeApimesEnvSet(
  settings: GlobalSettings,
  value: string
): AgentLaunchSettingsMutation[] {
  return inlineConfigAgents()
    .filter(([agent, variable]) => resolveTuiAgentLaunchEnv(agent, settings)[variable] !== value)
    .map(([agent, variable]) => apimesEnvSet(agent, variable, value))
}

/** Removes APIMes's inline config at sign-out; a value the user set stays. */
export function opencodeApimesEnvRemove(settings: GlobalSettings): AgentLaunchSettingsMutation[] {
  return inlineConfigAgents()
    .filter(([agent, variable]) =>
      isOpencodeApimesConfig(resolveTuiAgentLaunchEnv(agent, settings)[variable])
    )
    .map(([agent, variable]) => apimesEnvRemove(agent, variable))
}
