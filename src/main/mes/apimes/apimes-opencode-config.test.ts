import { describe, expect, it } from 'vitest'
import { getDefaultSettings } from '../../../shared/orca-profiles/constants'
import { agentLaunchSettingsMutationUpdates } from '../../../shared/agent-launch/choices/agent-launch-settings'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import {
  isOpencodeApimesConfig,
  opencodeApimesConfig,
  opencodeApimesEnvRemove,
  opencodeApimesEnvSet
} from './apimes-opencode-config'

const CONFIG = opencodeApimesConfig('https://apimes.example/', [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', protocol: 'messages' }
])

describe('OpenCode inline config', () => {
  it('declares an APIMes Responses provider that reads the key from the environment', () => {
    expect(JSON.parse(CONFIG).provider.apimes).toEqual({
      npm: '@ai-sdk/openai',
      name: 'APIMes',
      options: { baseURL: 'https://apimes.example/v1', apiKey: '{env:MES_APIMES_KEY}' },
      models: {
        'claude-opus-5-5': {
          name: 'Claude Opus 5.5',
          attachment: true,
          modalities: { input: ['text', 'image'], output: ['text'] }
        }
      }
    })
    expect(isOpencodeApimesConfig(CONFIG)).toBe(true)
    expect(isOpencodeApimesConfig('{"provider":{"mine":{}}}')).toBe(false)
    expect(isOpencodeApimesConfig('not json')).toBe(false)
  })

  it('sets it for both OpenCode agents and removes only its own at sign-out', () => {
    let settings = getDefaultSettings('/home/u')
    for (const mutation of opencodeApimesEnvSet(settings, CONFIG)) {
      settings = { ...settings, ...agentLaunchSettingsMutationUpdates(settings, mutation, 'linux') }
    }
    for (const agent of ['opencode', 'opencode2'] as const) {
      expect(resolveTuiAgentLaunchEnv(agent, settings).OPENCODE_CONFIG_CONTENT).toBe(CONFIG)
    }
    expect(opencodeApimesEnvSet(settings, CONFIG)).toEqual([])
    expect(opencodeApimesEnvRemove(settings).map((m) => ('agent' in m ? m.agent : null))).toEqual([
      'opencode',
      'opencode2'
    ])
  })
})
