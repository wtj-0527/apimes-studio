import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clineApimesSettings,
  clineApimesSettingsPath,
  removeClineApimesSettings,
  writeClineApimesSettings
} from './apimes-cline-config'

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'apimes-cline-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('Cline APIMes settings', () => {
  it('lives beside Cline own settings, following CLINE_DIR', () => {
    expect(clineApimesSettingsPath({}, '/h')).toBe(
      join('/h', '.cline', 'data', 'settings', 'apimes-providers.json')
    )
    expect(clineApimesSettingsPath({ CLINE_DIR: '/c' }, '/h')).toBe(
      join('/c', 'data', 'settings', 'apimes-providers.json')
    )
  })

  it('names APIMes /v1 as the openai-compatible endpoint and never the key', async () => {
    const now = new Date('2026-12-06T00:00:00.000Z')
    expect(clineApimesSettings('https://apimes.example/', now)).toEqual({
      version: 1,
      lastUsedProvider: 'openai-compatible',
      modes: {},
      providers: {
        'openai-compatible': {
          settings: { provider: 'openai-compatible', baseUrl: 'https://apimes.example/v1' },
          updatedAt: '2026-12-06T00:00:00.000Z',
          tokenSource: 'manual'
        }
      }
    })
    const path = join(dir, 'data', 'settings', 'apimes-providers.json')
    await writeClineApimesSettings('https://apimes.example', path)
    const written = await readFile(path, 'utf8')
    expect(JSON.parse(written).providers['openai-compatible'].settings).not.toHaveProperty('apiKey')
    await removeClineApimesSettings(path)
    await expect(readFile(path)).rejects.toThrow()
    await removeClineApimesSettings(path)
  })
})
