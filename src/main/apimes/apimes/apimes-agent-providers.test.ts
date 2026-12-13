import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  refreshApimesAgentConfigs,
  removeApimesAgentConfigs,
  writeApimesAgentConfigs
} from './apimes-agent-providers'
import type { ApimesModel } from './apimes-model-catalog'

const MODELS: ApimesModel[] = [{ id: 'gpt-6-sol', label: 'GPT-6 Sol', protocol: 'responses' }]

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'apimes-agent-providers-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function config(agent: string, home: string, always?: true) {
  return {
    agent,
    path: () => join(dir, home, 'config'),
    ...(always ? { always } : {}),
    write: vi.fn(async () => {}),
    remove: vi.fn(async () => {})
  }
}

it('writes only the agents whose home exists, and Pi always', async () => {
  await mkdir(join(dir, 'installed'))
  const installed = config('grok', 'installed')
  const missing = config('codebuddy', 'missing')
  const pi = config('pi', 'pi-home', true)
  await writeApimesAgentConfigs('https://apimes.example', MODELS, [installed, missing, pi])
  expect(installed.write).toHaveBeenCalledWith(
    'https://apimes.example',
    MODELS,
    join(dir, 'installed', 'config')
  )
  expect(missing.write).not.toHaveBeenCalled()
  expect(pi.write).toHaveBeenCalled()
})

it("keeps going when one agent's config fails, and removes every entry", async () => {
  await mkdir(join(dir, 'a'))
  await mkdir(join(dir, 'b'))
  const broken = config('grok', 'a')
  broken.write.mockRejectedValueOnce(new Error('bad file'))
  const fine = config('codebuddy', 'b')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  await writeApimesAgentConfigs('https://apimes.example', MODELS, [broken, fine])
  expect(fine.write).toHaveBeenCalled()
  await removeApimesAgentConfigs([broken, fine])
  expect(broken.remove).toHaveBeenCalled()
  expect(fine.remove).toHaveBeenCalled()
  warn.mockRestore()
})

it("refreshes from the key's list, throttled for the usage poll, never throwing", async () => {
  const pi = config('pi', 'pi', true)
  const load = vi.fn(async () => MODELS)
  expect(await refreshApimesAgentConfigs('b', load, { configs: [pi] })).toBe(MODELS)
  expect(await refreshApimesAgentConfigs('b', load, { configs: [pi], throttled: true })).toBeNull()
  expect(load).toHaveBeenCalledTimes(1)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const failing = async () => {
    throw new Error('offline')
  }
  expect(await refreshApimesAgentConfigs('b', failing, { configs: [pi] })).toBeNull()
  expect(warn).toHaveBeenCalled()
  warn.mockRestore()
})
