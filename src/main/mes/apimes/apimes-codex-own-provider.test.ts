import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../../shared/branding/mes-fork-mode'
import { codexOwnProviderModels, withCodexOwnProviderModels } from './apimes-codex-own-provider'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

// `config/read` as Codex 0.174 answers for a config.toml on DeepSeek (checked 12-12).
const deepseek = {
  model: 'deepseek-chat',
  model_provider: 'deepseek',
  model_providers: {
    deepseek: {
      name: 'DeepSeek',
      base_url: 'https://api.deepseek.com/v1',
      env_key: 'DEEPSEEK_API_KEY',
      requires_openai_auth: false
    }
  },
  profiles: {
    pro: { model: 'deepseek-v4-pro', model_provider: 'deepseek' },
    other: { model: 'qwen-max', model_provider: 'dashscope' }
  }
}

const gpt = { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', isDefault: true, efforts: [] }

describe('Codex on a provider of its own', () => {
  it('lists the configured model and its profiles on that provider', () => {
    expect(codexOwnProviderModels(deepseek)).toEqual(['deepseek-chat', 'deepseek-v4-pro'])
    expect(withCodexOwnProviderModels([gpt], ['deepseek-chat', 'deepseek-v4-pro'])).toEqual([
      {
        id: 'deepseek-chat',
        label: 'deepseek-chat',
        isDefault: true,
        efforts: [],
        declaredDefaultEffort: null
      },
      {
        id: 'deepseek-v4-pro',
        label: 'deepseek-v4-pro',
        isDefault: false,
        efforts: [],
        declaredDefaultEffort: null
      }
    ])
  })

  it("keeps Codex's list on OpenAI, APIMes, or a provider that uses the OpenAI login", () => {
    expect(codexOwnProviderModels({ model: 'gpt-6.2-sol' })).toBeNull()
    expect(codexOwnProviderModels({ model: 'gpt-6.2-sol', model_provider: 'openai' })).toBeNull()
    expect(
      codexOwnProviderModels({ model: 'gpt-6.2-sol', model_provider: 'mes_apimes' })
    ).toBeNull()
    expect(
      codexOwnProviderModels({
        model: 'gpt-6.2-sol',
        model_provider: 'azure',
        model_providers: { azure: { requires_openai_auth: true } }
      })
    ).toBeNull()
    expect(codexOwnProviderModels({ model_provider: 'deepseek' })).toBeNull()
    expect(withCodexOwnProviderModels([gpt], undefined)).toEqual([gpt])
  })

  it('changes nothing upstream', () => {
    setMesUpstreamTestMode(true)
    expect(withCodexOwnProviderModels([gpt], ['deepseek-chat'])).toEqual([gpt])
  })
})
