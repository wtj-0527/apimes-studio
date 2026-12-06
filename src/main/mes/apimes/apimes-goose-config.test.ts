import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getDefaultSettings } from '../../../shared/orca-profiles/constants'
import {
  gooseApimesEnvRemove,
  gooseApimesEnvSet,
  gooseApimesProviderPath,
  removeGooseApimesProvider,
  writeGooseApimesProvider
} from './apimes-goose-config'
import type { ApimesModel } from './apimes-model-catalog'

const MODELS: ApimesModel[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', protocol: 'messages' },
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', protocol: 'responses' }
]

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'apimes-goose-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('Goose custom_apimes provider', () => {
  it('follows Goose own config dir', () => {
    const file = join('custom_providers', 'custom_apimes.json')
    expect(gooseApimesProviderPath({}, '/h', 'linux')).toBe(join('/h', '.config', 'goose', file))
    expect(gooseApimesProviderPath({ XDG_CONFIG_HOME: '/x' }, '/h', 'darwin')).toBe(
      join('/x', 'goose', file)
    )
    expect(gooseApimesProviderPath({ GOOSE_PATH_ROOT: '/g' }, '/h', 'linux')).toBe(
      join('/g', 'config', file)
    )
    expect(gooseApimesProviderPath({ GOOSE_PATH_ROOT: 'relative' }, '/h', 'linux')).toBe(
      join('/h', '.config', 'goose', file)
    )
    expect(gooseApimesProviderPath({ APPDATA: 'C:/A' }, 'C:/U', 'win32')).toBe(
      join('C:/A', 'Block', 'goose', 'config', file)
    )
  })

  it('lists every model and reads the key from MES_APIMES_KEY', async () => {
    const path = join(dir, 'custom_providers', 'custom_apimes.json')
    await writeGooseApimesProvider('https://apimes.example/', MODELS, path)
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({
      name: 'custom_apimes',
      engine: 'openai',
      display_name: 'APIMes',
      api_key_env: 'MES_APIMES_KEY',
      base_url: 'https://apimes.example/v1',
      models: [
        { name: 'claude-opus-5-5', context_limit: 200_000 },
        { name: 'gpt-5.6-sol', context_limit: 200_000 }
      ],
      dynamic_models: false,
      supports_streaming: true
    })
    await removeGooseApimesProvider(path)
    await expect(readFile(path)).rejects.toThrow()
  })

  it('starts Goose on APIMes, keeps an offered model, and leaves a user provider alone', () => {
    const settings = getDefaultSettings('/home/test')
    expect(gooseApimesEnvSet(settings, MODELS)).toEqual([
      { type: 'environment-set', agent: 'goose', name: 'GOOSE_PROVIDER', value: 'custom_apimes' },
      { type: 'environment-set', agent: 'goose', name: 'GOOSE_MODEL', value: 'claude-opus-5-5' }
    ])
    expect(gooseApimesEnvSet(settings, [])).toEqual([])
    expect(gooseApimesEnvRemove(settings)).toEqual([])
  })
})
