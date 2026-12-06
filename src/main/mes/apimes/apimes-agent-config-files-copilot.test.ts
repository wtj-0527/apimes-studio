import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  copilotKeyCommand,
  copilotProvidersPath,
  removeCopilotApimesModels,
  writeCopilotApimesModels
} from './apimes-agent-config-files-copilot'
import type { ApimesModel } from './apimes-model-catalog'
import { apimesAgentWiring } from '../../../shared/mes/apimes/apimes-agent-wiring'

const BASE = 'https://apimes.example/'
const MODELS: ApimesModel[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', protocol: 'messages' },
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', protocol: 'responses' },
  { id: 'glm-5', label: 'GLM 5', protocol: 'chat' }
]

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'apimes-copilot-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const read = async (path: string) => JSON.parse(await readFile(path, 'utf8'))

describe('Copilot providers.json', () => {
  it('follows COPILOT_PROVIDERS_CONFIG, then COPILOT_HOME', () => {
    expect(copilotProvidersPath({ COPILOT_PROVIDERS_CONFIG: '/p.json' }, '/h')).toBe('/p.json')
    expect(copilotProvidersPath({ COPILOT_HOME: '/c' }, '/h')).toBe(join('/c', 'providers.json'))
    expect(copilotProvidersPath({}, '/h')).toBe(join('/h', '.copilot', 'providers.json'))
  })

  it('reads the key from the launch environment, never writing it', () => {
    expect(copilotKeyCommand('linux')).toBe('printenv MES_APIMES_KEY')
    expect(copilotKeyCommand('win32')).toBe('cmd /d /s /c "echo %MES_APIMES_KEY%"')
  })

  it('adds one provider per protocol and keeps the user own entries', async () => {
    const path = join(dir, 'providers.json')
    await writeFile(
      path,
      JSON.stringify({
        providers: [{ name: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }],
        models: [{ id: 'qwen3:8b', provider: 'local' }]
      })
    )
    await writeCopilotApimesModels(BASE, MODELS, path)
    await writeCopilotApimesModels(BASE, MODELS, path)
    const data = await read(path)
    expect(data.providers).toEqual([
      { name: 'local', baseUrl: 'http://127.0.0.1:11434/v1' },
      {
        name: 'apimes-messages',
        type: 'anthropic',
        baseUrl: 'https://apimes.example',
        apiKeyCommand: copilotKeyCommand()
      },
      {
        name: 'apimes-responses',
        type: 'openai',
        baseUrl: 'https://apimes.example/v1',
        wireApi: 'responses',
        apiKeyCommand: copilotKeyCommand()
      },
      {
        name: 'apimes',
        type: 'openai',
        baseUrl: 'https://apimes.example/v1',
        apiKeyCommand: copilotKeyCommand()
      }
    ])
    expect(data.models).toEqual([
      { id: 'qwen3:8b', provider: 'local' },
      { id: 'claude-opus-5-5', provider: 'apimes-messages', name: 'Claude Opus 5.5' },
      { id: 'gpt-5.6-sol', provider: 'apimes-responses', name: 'GPT-5.6 Sol' },
      { id: 'glm-5', provider: 'apimes', name: 'GLM 5' }
    ])
    expect(JSON.stringify(data)).not.toContain('sk-')

    await removeCopilotApimesModels(path)
    expect(await read(path)).toEqual({
      providers: [{ name: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }],
      models: [{ id: 'qwen3:8b', provider: 'local' }]
    })
  })

  it('leaves a file without APIMes untouched and an absent one absent', async () => {
    const path = join(dir, 'providers.json')
    await removeCopilotApimesModels(path)
    await expect(readFile(path)).rejects.toThrow()
    await writeFile(path, '{"providers":[]}\n')
    await removeCopilotApimesModels(path)
    expect(await readFile(path, 'utf8')).toBe('{"providers":[]}\n')
  })

  it('names a picked model the way Copilot ACP lists it', () => {
    const wiring = apimesAgentWiring('copilot')
    expect(wiring?.pickerModelId('claude-opus-5-5', 'messages')).toBe(
      'apimes-messages/claude-opus-5-5'
    )
    expect(wiring?.pickerModelId('gpt-5.6-sol', 'responses')).toBe('apimes-responses/gpt-5.6-sol')
    expect(wiring?.pickerModelId('glm-5', 'chat')).toBe('apimes/glm-5')
  })
})
