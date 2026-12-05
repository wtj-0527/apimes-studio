import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  piApimesProvider,
  piModelsPath,
  removePiApimesProvider,
  writePiApimesProvider
} from './apimes-pi-models'
import type { ApimesModel } from './apimes-model-catalog'

const BASE = 'https://apimes.example/'
const MODELS: ApimesModel[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', protocol: 'messages' },
  { id: 'gpt-6-sol', label: 'GPT-6 Sol', protocol: 'responses' },
  { id: 'deepseek-v5', label: 'DeepSeek V5', protocol: 'chat' }
]

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'apimes-pi-models-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('Pi models.json', () => {
  it('lives in PI_CODING_AGENT_DIR, else ~/.pi/agent', () => {
    expect(piModelsPath({ PI_CODING_AGENT_DIR: '/x/pi' })).toBe(join('/x/pi', 'models.json'))
    expect(piModelsPath({})).toMatch(/[\\/]\.pi[\\/]agent[\\/]models\.json$/)
  })

  it('sends each model in its own protocol, with the key from the environment', () => {
    expect(piApimesProvider(BASE, MODELS)).toEqual({
      name: 'APIMes',
      baseUrl: 'https://apimes.example/v1',
      apiKey: '$MES_APIMES_KEY',
      api: 'openai-completions',
      models: [
        {
          id: 'claude-opus-5-5',
          name: 'Claude Opus 5.5',
          api: 'anthropic-messages',
          // Anthropic's SDK appends /v1/messages itself.
          baseUrl: 'https://apimes.example'
        },
        { id: 'gpt-6-sol', name: 'GPT-6 Sol', api: 'openai-responses' },
        { id: 'deepseek-v5', name: 'DeepSeek V5', api: 'openai-completions' }
      ]
    })
  })

  it("adds and removes only APIMes's provider, keeping the user's", async () => {
    const path = join(dir, 'agent', 'models.json')
    await writePiApimesProvider(BASE, MODELS, path)
    const own = { $schema: 'x', providers: { ollama: { baseUrl: 'http://localhost:11434/v1' } } }
    await writeFile(path, JSON.stringify(own))
    await writePiApimesProvider(BASE, MODELS, path)
    const written = JSON.parse(await readFile(path, 'utf8'))
    expect(written.$schema).toBe('x')
    expect(Object.keys(written.providers)).toEqual(['ollama', 'apimes'])
    expect(JSON.stringify(written)).not.toContain('sk-')

    await removePiApimesProvider(path)
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(own)
    // Nothing to remove: the file is left as it is.
    await removePiApimesProvider(join(dir, 'missing.json'))
  })

  it('leaves a file it cannot read alone', async () => {
    const path = join(dir, 'models.json')
    await writeFile(path, '[1]')
    await expect(writePiApimesProvider(BASE, MODELS, path)).rejects.toThrow('not a JSON object')
    expect(await readFile(path, 'utf8')).toBe('[1]')
  })
})
