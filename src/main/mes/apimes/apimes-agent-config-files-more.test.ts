import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse as parseToml } from 'smol-toml'
import { parse as parseJsonc } from 'jsonc-parser'
import {
  kimiConfigPath,
  qwenSettingsPath,
  removeCommandCodeApimesProvider,
  removeKimiApimesModels,
  removeQwenApimesModels,
  writeCommandCodeApimesProvider,
  writeKimiApimesModels,
  writeQwenApimesModels
} from './apimes-agent-config-files-more'
import type { ApimesModel } from './apimes-model-catalog'

const BASE = 'https://apimes.example/'
const MODELS: ApimesModel[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', protocol: 'messages' },
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', protocol: 'responses' },
  { id: 'glm-5', label: 'GLM 5', protocol: 'chat' }
]

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'apimes-agent-configs-more-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('Kimi config.toml', () => {
  it('follows KIMI_CODE_HOME', () => {
    expect(kimiConfigPath({ KIMI_CODE_HOME: '/k' }, '/home/u')).toBe(join('/k', 'config.toml'))
    expect(kimiConfigPath({}, '/home/u')).toBe(join('/home/u', '.kimi-code', 'config.toml'))
  })

  it('adds a provider and one alias per model in each family’s protocol, then removes them', async () => {
    const path = join(dir, 'config.toml')
    const mine = 'default_model = "kimi-code/kimi-for-coding"\n'
    await writeFile(path, mine)
    await writeKimiApimesModels(BASE, MODELS, path)
    await writeKimiApimesModels(BASE, MODELS, path)
    const config = parseToml(await readFile(path, 'utf8'))
    expect(config.default_model).toBe('kimi-code/kimi-for-coding')
    expect(config.providers).toEqual({
      apimes: {
        type: 'openai',
        display_name: 'APIMes',
        base_url: 'https://apimes.example/v1',
        api_key_env: 'MES_APIMES_KEY'
      }
    })
    const models: Record<string, Record<string, unknown>> = JSON.parse(
      JSON.stringify(config.models)
    )
    expect(Object.keys(models)).toEqual([
      'apimes/claude-opus-5-5',
      'apimes/gpt-5.6-sol',
      'apimes/glm-5'
    ])
    expect(Object.values(models).map((model) => model.protocol)).toEqual([
      'anthropic',
      'openai_responses',
      'openai'
    ])
    expect(models['apimes/glm-5']).toMatchObject({
      provider: 'apimes',
      model: 'glm-5',
      max_context_size: 200000
    })
    expect(await readFile(path, 'utf8')).not.toContain('sk-')
    await removeKimiApimesModels(path)
    expect(await readFile(path, 'utf8')).toBe(mine)
  })
})

describe('Qwen settings.json', () => {
  it('follows QWEN_HOME', () => {
    expect(qwenSettingsPath({ QWEN_HOME: '/q' }, '/home/u')).toBe(join('/q', 'settings.json'))
  })

  it('adds entries reading MES_APIMES_KEY beside the user’s own, keeping comments, and removes them', async () => {
    const path = join(dir, 'settings.json')
    const mine = {
      id: 'qwen3-coder',
      name: 'Mine',
      baseUrl: 'http://localhost:8000/v1',
      envKey: 'MY_KEY'
    }
    await writeFile(
      path,
      `{\n  // mine\n  "modelProviders": { "openai": [${JSON.stringify(mine)}] }\n}\n`
    )
    await writeQwenApimesModels(BASE, MODELS, path)
    await writeQwenApimesModels(BASE, MODELS, path)
    const text = await readFile(path, 'utf8')
    expect(text).toContain('// mine')
    const settings = parseJsonc(text)
    expect(settings.modelProviders.openai).toEqual([
      mine,
      {
        id: 'gpt-5.6-sol',
        name: 'GPT-5.6 Sol',
        baseUrl: 'https://apimes.example/v1',
        envKey: 'MES_APIMES_KEY',
        wireApi: 'responses'
      },
      { id: 'glm-5', name: 'GLM 5', baseUrl: 'https://apimes.example/v1', envKey: 'MES_APIMES_KEY' }
    ])
    expect(settings.modelProviders.anthropic).toEqual([
      {
        id: 'claude-opus-5-5',
        name: 'Claude Opus 5.5',
        baseUrl: 'https://apimes.example',
        envKey: 'MES_APIMES_KEY'
      }
    ])
    // Nothing was selected, so Qwen starts on APIMes's first model instead of its provider picker.
    expect(settings.security).toEqual({ auth: { selectedType: 'anthropic' } })
    expect(settings.model).toEqual({ name: 'claude-opus-5-5', baseUrl: 'https://apimes.example' })
    await removeQwenApimesModels(path)
    const left = parseJsonc(await readFile(path, 'utf8'))
    expect(left.modelProviders).toEqual({ openai: [mine] })
    expect(left.security).toBeUndefined()
    expect(left.model).toBeUndefined()
  })

  it('keeps a selection the user made, and replaces its own once the plan drops the model', async () => {
    const path = join(dir, 'settings.json')
    const own = {
      security: { auth: { selectedType: 'qwen-oauth' } },
      model: { name: 'coder-model' }
    }
    await writeFile(path, JSON.stringify(own))
    await writeQwenApimesModels(BASE, MODELS, path)
    let settings = parseJsonc(await readFile(path, 'utf8'))
    expect(settings.security).toEqual(own.security)
    expect(settings.model).toEqual(own.model)
    await removeQwenApimesModels(path)
    expect(parseJsonc(await readFile(path, 'utf8'))).toEqual(own)

    await writeFile(path, '{}')
    await writeQwenApimesModels(BASE, MODELS, path)
    await writeQwenApimesModels(BASE, MODELS.slice(1), path)
    settings = parseJsonc(await readFile(path, 'utf8'))
    expect(settings.security).toEqual({ auth: { selectedType: 'openai' } })
    expect(settings.model).toEqual({ name: 'gpt-5.6-sol', baseUrl: 'https://apimes.example/v1' })
  })

  it('leaves no modelProviders behind when APIMes added them all', async () => {
    const path = join(dir, 'settings.json')
    await writeQwenApimesModels(BASE, MODELS, path)
    await removeQwenApimesModels(path)
    expect(parseJsonc(await readFile(path, 'utf8'))).toEqual({})
  })
})

describe('Command Code providers.json', () => {
  it('adds provider.apimes with a key reference and per-model APIs, then removes it', async () => {
    const path = join(dir, 'providers.json')
    await writeFile(
      path,
      '{ "provider": { "local": { "baseURL": "http://localhost:1234/v1", "models": { "m": {} } } } }\n'
    )
    await writeCommandCodeApimesProvider(BASE, MODELS, path)
    const config = JSON.parse(await readFile(path, 'utf8'))
    expect(config.provider.local.baseURL).toBe('http://localhost:1234/v1')
    expect(config.provider.apimes).toEqual({
      name: 'APIMes',
      api: 'openai-completions',
      baseURL: 'https://apimes.example/v1',
      apiKey: '{env:MES_APIMES_KEY}',
      models: {
        'claude-opus-5-5': { name: 'Claude Opus 5.5', api: 'anthropic-messages' },
        'gpt-5.6-sol': { name: 'GPT-5.6 Sol', api: 'openai-responses' },
        'glm-5': { name: 'GLM 5', api: 'openai-completions' }
      }
    })
    await removeCommandCodeApimesProvider(path)
    expect(Object.keys(JSON.parse(await readFile(path, 'utf8')).provider)).toEqual(['local'])
  })
})
