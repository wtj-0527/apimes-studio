import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse as parseToml } from 'smol-toml'
import { parse as parseYaml } from 'yaml'
import {
  codebuddyApimesModels,
  grokConfigPath,
  removeCodebuddyApimesModels,
  removeGrokApimesModels,
  removeOmpApimesProvider,
  writeCodebuddyApimesModels,
  writeGrokApimesModels,
  writeOmpApimesProvider
} from './apimes-agent-config-files'
import type { ApimesModel } from './apimes-model-catalog'

const BASE = 'https://apimes.example/'
const MODELS: ApimesModel[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', protocol: 'messages' },
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', protocol: 'responses' }
]

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'apimes-agent-configs-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('OMP models.yml', () => {
  it("adds and removes APIMes's provider, keeping the user's comments and providers", async () => {
    const path = join(dir, 'agent', 'models.yml')
    await mkdir(join(dir, 'agent'))
    await writeFile(path, '# mine\nproviders:\n  ollama:\n    baseUrl: http://localhost:11434/v1\n')
    await writeOmpApimesProvider(BASE, MODELS, path)
    const text = await readFile(path, 'utf8')
    expect(text).toContain('# mine')
    const written = parseYaml(text)
    expect(written.providers.ollama).toEqual({ baseUrl: 'http://localhost:11434/v1' })
    expect(written.providers.apimes.apiKey).toBe('MES_APIMES_KEY')
    expect(written.providers.apimes.models.map((m: { api: string }) => m.api)).toEqual([
      'anthropic-messages',
      'openai-responses'
    ])
    await removeOmpApimesProvider(path)
    expect(parseYaml(await readFile(path, 'utf8')).providers).toEqual({
      ollama: { baseUrl: 'http://localhost:11434/v1' }
    })
  })

  it('leaves a file it cannot read alone', async () => {
    const path = join(dir, 'models.yml')
    await writeFile(path, 'providers: [unclosed')
    await expect(writeOmpApimesProvider(BASE, MODELS, path)).rejects.toThrow('not valid YAML')
    expect(await readFile(path, 'utf8')).toBe('providers: [unclosed')
  })
})

describe('Grok config.toml', () => {
  it('lives in GROK_HOME, else ~/.grok', () => {
    expect(grokConfigPath({ GROK_HOME: '/x/grok' }, '/home/u')).toBe(join('/x/grok', 'config.toml'))
    expect(grokConfigPath({}, '/home/u')).toBe(join('/home/u', '.grok', 'config.toml'))
  })

  it('appends one Responses model table per APIMes model and replaces it on refresh', async () => {
    const path = join(dir, 'config.toml')
    await writeFile(path, '# mine\n[models]\ndefault = "grok-4.7"\n')
    await writeGrokApimesModels(BASE, MODELS, path)
    await writeGrokApimesModels(BASE, MODELS.slice(1), path)
    const text = await readFile(path, 'utf8')
    expect(text.startsWith('# mine\n[models]\ndefault = "grok-4.7"\n\n# >>> APIMes')).toBe(true)
    const parsed: { model?: unknown } = parseToml(text)
    expect(Object.keys(parsed.model ?? {})).toEqual(['apimes-gpt-5.6-sol'])
    expect(parsed).toHaveProperty(['model', 'apimes-gpt-5.6-sol'], {
      model: 'gpt-5.6-sol',
      name: 'GPT-5.6 Sol',
      base_url: 'https://apimes.example/v1',
      env_key: 'MES_APIMES_KEY',
      api_backend: 'responses'
    })
    await removeGrokApimesModels(path)
    expect(await readFile(path, 'utf8')).toBe('# mine\n[models]\ndefault = "grok-4.7"\n')
  })
})

describe('CodeBuddy models.json', () => {
  it('sends every model over Chat Completions with the key from the environment', () => {
    expect(codebuddyApimesModels(BASE, MODELS)[0]).toEqual({
      id: 'apimes/claude-opus-5-5',
      name: 'Claude Opus 5.5',
      vendor: 'APIMes',
      apiKey: '${MES_APIMES_KEY}',
      url: 'https://apimes.example/v1/chat/completions',
      supportsToolCall: true,
      supportsImages: true,
      supportsReasoning: true
    })
  })

  it("adds and removes APIMes's models, keeping the user's and their dropdown limit", async () => {
    const path = join(dir, 'models.json')
    const own = {
      models: [{ id: 'mine', url: 'http://x/chat/completions' }],
      availableModels: ['mine']
    }
    await writeFile(path, JSON.stringify(own))
    await writeCodebuddyApimesModels(BASE, MODELS, path)
    await writeCodebuddyApimesModels(BASE, MODELS, path)
    const written = JSON.parse(await readFile(path, 'utf8'))
    expect(written.models.map((m: { id: string }) => m.id)).toEqual([
      'mine',
      'apimes/claude-opus-5-5',
      'apimes/gpt-5.6-sol'
    ])
    expect(written.availableModels).toEqual([
      'mine',
      'apimes/claude-opus-5-5',
      'apimes/gpt-5.6-sol'
    ])
    await removeCodebuddyApimesModels(path)
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(own)
  })
})
