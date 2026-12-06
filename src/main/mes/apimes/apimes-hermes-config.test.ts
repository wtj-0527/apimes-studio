import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import {
  hermesConfigPath,
  removeHermesApimesModels,
  writeHermesApimesModels
} from './apimes-hermes-config'
import type { ApimesModel } from './apimes-model-catalog'
import { apimesAgentWiring } from '../../../shared/mes/apimes/apimes-agent-wiring'

const MODELS: ApimesModel[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', protocol: 'messages' },
  { id: 'glm-5', label: 'GLM 5', protocol: 'chat' }
]

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'apimes-hermes-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('Hermes providers.apimes', () => {
  it('follows HERMES_HOME', () => {
    expect(hermesConfigPath({ HERMES_HOME: '/hh' })).toBe(join('/hh', 'config.yaml'))
    expect(hermesConfigPath({}, '/h', 'linux')).toBe(join('/h', '.hermes', 'config.yaml'))
    expect(hermesConfigPath({ LOCALAPPDATA: '/L' }, '/U', 'win32')).toBe(
      join('/L', 'hermes', 'config.yaml')
    )
  })

  it('adds a chat-completions endpoint reading MES_APIMES_KEY and keeps the user config', async () => {
    const path = join(dir, 'config.yaml')
    const own =
      '# my setup\nmodel:\n  provider: openrouter # mine\nproviders:\n  local:\n    api: http://127.0.0.1:8080/v1\n'
    await writeFile(path, own)
    await writeHermesApimesModels('https://apimes.example/', MODELS, path)
    await writeHermesApimesModels('https://apimes.example/', MODELS, path)
    const text = await readFile(path, 'utf8')
    expect(text).toContain('# my setup')
    expect(text).toContain('# mine')
    expect(parse(text).providers).toEqual({
      local: { api: 'http://127.0.0.1:8080/v1' },
      apimes: {
        name: 'APIMes',
        api: 'https://apimes.example/v1',
        key_env: 'MES_APIMES_KEY',
        transport: 'chat_completions',
        models: { 'claude-opus-5-5': {}, 'glm-5': {} }
      }
    })
    await removeHermesApimesModels(path)
    expect(parse(await readFile(path, 'utf8'))).toEqual(parse(own))
  })

  it('writes the profile Hermes runs and drops an emptied providers map', async () => {
    await mkdir(join(dir, 'profiles', 'work'), { recursive: true })
    await writeFile(join(dir, 'active_profile'), 'work\n')
    await writeHermesApimesModels('https://apimes.example', MODELS, join(dir, 'config.yaml'))
    const profile = join(dir, 'profiles', 'work', 'config.yaml')
    const written = parse(await readFile(profile, 'utf8'))
    expect(written.providers.apimes.key_env).toBe('MES_APIMES_KEY')
    // Hermes opens no session without a model: a config with none starts on APIMes.
    expect(written.model).toEqual({ provider: 'apimes', default: 'claude-opus-5-5' })
    await removeHermesApimesModels(join(dir, 'config.yaml'))
    expect(parse(await readFile(profile, 'utf8')) ?? {}).toEqual({})
  })

  it('leaves a config that is not a mapping alone', async () => {
    const path = join(dir, 'config.yaml')
    await writeFile(path, '- a\n- b\n')
    await expect(writeHermesApimesModels('https://apimes.example', MODELS, path)).rejects.toThrow()
    expect(await readFile(path, 'utf8')).toBe('- a\n- b\n')
  })

  it('names a picked model the way Hermes ACP resolves it', () => {
    expect(apimesAgentWiring('hermes')?.pickerModelId('glm-5', 'chat')).toBe('custom:apimes:glm-5')
  })
})
