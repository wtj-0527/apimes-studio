import { describe, expect, it } from 'vitest'
import { getDefaultSettings } from '../../../shared/orca-profiles/constants'
import {
  agentLaunchSettingsMutationUpdates,
  type AgentLaunchSettingsMutation
} from '../../../shared/agent-launch/choices/agent-launch-settings'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { openclaudeModelEnvRemove, openclaudeModelEnvSet } from './apimes-openclaude-model'
import type { ApimesModel } from './apimes-model-catalog'

const MODELS: ApimesModel[] = [
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', protocol: 'responses' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', protocol: 'messages' }
]

function applied(
  settings: GlobalSettings,
  mutations: AgentLaunchSettingsMutation[]
): GlobalSettings {
  return mutations.reduce(
    (current, mutation) => ({
      ...current,
      ...agentLaunchSettingsMutationUpdates(current, mutation, 'linux')
    }),
    settings
  )
}

const env = (settings: GlobalSettings) => resolveTuiAgentLaunchEnv('openclaude', settings)

describe('OpenClaude model', () => {
  it('is the plan’s first Claude model until sign-out, and follows the plan', () => {
    let settings = applied(getDefaultSettings('/home/u'), [])
    settings = applied(settings, openclaudeModelEnvSet(settings, MODELS))
    expect(env(settings).ANTHROPIC_MODEL).toBe('claude-opus-5-5')
    expect(openclaudeModelEnvSet(settings, MODELS)).toEqual([])
    const next: ApimesModel[] = [{ id: 'claude-sonnet-5-5', label: 'S', protocol: 'messages' }]
    settings = applied(settings, openclaudeModelEnvSet(settings, next))
    expect(env(settings).ANTHROPIC_MODEL).toBe('claude-sonnet-5-5')
    settings = applied(settings, openclaudeModelEnvRemove(settings))
    expect(env(settings).ANTHROPIC_MODEL).toBeUndefined()
    expect(env(settings).MES_APIMES_MODEL).toBeUndefined()
  })

  it('never replaces or removes a model the user set', () => {
    let settings = applied(getDefaultSettings('/home/u'), [
      { type: 'environment-set', agent: 'openclaude', name: 'ANTHROPIC_MODEL', value: 'mine' }
    ])
    expect(openclaudeModelEnvSet(settings, MODELS)).toEqual([])
    settings = applied(settings, openclaudeModelEnvRemove(settings))
    expect(env(settings).ANTHROPIC_MODEL).toBe('mine')
  })
})
