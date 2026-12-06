import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import {
  dshApimesOverlay,
  dshOverlayPath,
  refreshDshOverlay,
  removeDshOverlay
} from './apimes-dsh-overlay'
import { apimesDshPatchArgs } from './apimes-dsh-patch-args'
import type { ApimesModel } from './apimes-model-catalog'

const MODELS: ApimesModel[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', protocol: 'messages' },
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', protocol: 'responses' },
  { id: 'glm-5', label: 'GLM 5', protocol: 'chat' }
]

// The shape `dsh --profile acp --dump-config` prints: entries, some inside groups, with `!!js`.
const COMPOSED = `# composed by dsh
- id: shell
  config:
    run: !!js/function "() => 1"
- id: group-llm
  config:
    entries:
      - id: llm-pi-ai
        config:
          providers:
            deepseek:
              apiKeyEnv: DEEPSEEK_API_KEY
              api: openai-completions
              baseURL: https://api.deepseek.com/v1
              headers: !!js/object "{ a: 1 }"
            apimes:
              api: openai-completions
              baseURL: https://stale.example/v1
`

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'apimes-dsh-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('DSH APIMes overlay', () => {
  it('lives in DSH_HOME', () => {
    expect(dshOverlayPath({}, '/h')).toBe(join('/h', '.dsh', 'apimes.patch.yml'))
    expect(dshOverlayPath({ DSH_HOME: '/d' }, '/h')).toBe(join('/d', 'apimes.patch.yml'))
  })

  it('carries the user routes and one APIMes route per protocol', () => {
    const overlay = dshApimesOverlay(COMPOSED, 'https://api.example/', MODELS)!
    // Tags the user wrote survive the copy.
    expect(overlay).toContain('!!js/object "{ a: 1 }"')
    const [entry] = parse(overlay, { logLevel: 'error' })
    expect(entry.id).toBe('llm-pi-ai')
    const { providers } = entry.config
    expect(Object.keys(providers)).toEqual([
      'deepseek',
      'apimes',
      'apimes-responses',
      'apimes-messages'
    ])
    expect(providers.apimes).toEqual({
      displayName: 'APIMes',
      apiKeyEnv: 'MES_APIMES_KEY',
      api: 'openai-completions',
      baseURL: 'https://api.example/v1',
      models: [{ id: 'glm-5', name: 'GLM 5' }]
    })
    expect(providers['apimes-responses']).toMatchObject({
      api: 'openai-responses',
      baseURL: 'https://api.example/v1',
      models: [
        {
          id: 'gpt-5.6-sol',
          reasoningEfforts: {
            off: null,
            low: 'low',
            medium: 'medium',
            high: 'high',
            xhigh: 'xhigh'
          }
        }
      ]
    })
    expect(providers['apimes-messages']).toMatchObject({
      api: 'anthropic-messages',
      baseURL: 'https://api.example',
      models: [{ id: 'claude-opus-5-5', reasoningEfforts: { max: 'max' } }]
    })
    expect(overlay).not.toContain('stale.example')
  })

  it('adds nothing to a profile without an enabled pi-ai entry', () => {
    expect(dshApimesOverlay('- id: shell\n', 'https://a', MODELS)).toBeNull()
    expect(dshApimesOverlay('- id: llm-pi-ai\n  disabled: true\n', 'https://a', MODELS)).toBeNull()
    expect(dshApimesOverlay(COMPOSED, 'https://a', [])).toBeNull()
  })

  it('turns the launch argument on with the file and off at sign-out', async () => {
    const env = { DSH_HOME: dir }
    await refreshDshOverlay('https://a', MODELS, env, async () => COMPOSED)
    const path = join(dir, 'apimes.patch.yml')
    expect(apimesDshPatchArgs()).toEqual(['--patch', path])
    expect(await readFile(path, 'utf8')).toContain('apimes-messages')

    await refreshDshOverlay('https://a', MODELS, env, async () => null)
    expect(apimesDshPatchArgs()).toEqual([])
    await expect(stat(path)).rejects.toThrow()

    await refreshDshOverlay('https://a', MODELS, env, async () => COMPOSED)
    await removeDshOverlay(env)
    expect(apimesDshPatchArgs()).toEqual([])
    await expect(stat(path)).rejects.toThrow()
  })
})
