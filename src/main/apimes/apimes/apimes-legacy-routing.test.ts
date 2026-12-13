import { describe, expect, it } from 'vitest'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { getDefaultSettings } from '../../../shared/orca-profiles/constants'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import {
  apimesEnvSet,
  apimesEnvRemove
} from '../../../shared/apimes/apimes/apimes-agent-env-mutations'
import { withApimesSettingsRenamed } from '../../../shared/apimes/apimes-legacy-names'
import { migrateLegacyApimesRouting } from './apimes-legacy-routing'
import { applyMutations, currentUserArgs, userArgsMutation } from './apimes-routing-settings'

const BASE = 'https://apimes.example'
const LEGACY_CODEX_ARGS = [
  '--search',
  '-c model_provider=mes_apimes',
  '-c model_providers.mes_apimes.name=APIMes',
  `-c model_providers.mes_apimes.base_url=${BASE}/v1`,
  '-c model_providers.mes_apimes.env_key=MES_APIMES_KEY',
  '-c model_providers.mes_apimes.wire_api=responses'
].join(' ')

function memoryStore(initial: GlobalSettings) {
  let settings = initial
  return {
    getSettings: () => settings,
    updateSettings: (updates: Partial<GlobalSettings>) => {
      settings = { ...settings, ...updates }
      return settings
    }
  }
}

describe('routing saved before the APIMes rename', () => {
  it('moves the old variables and Codex provider to the current names', () => {
    const store = memoryStore(getDefaultSettings('/home/user'))
    applyMutations(store, (current) => [
      apimesEnvSet('pi', 'MES_APIMES_KEY', 'sk-test'),
      apimesEnvSet('openclaude', 'MES_APIMES_MODEL', 'gpt-test'),
      userArgsMutation(current, LEGACY_CODEX_ARGS)
    ])

    expect(migrateLegacyApimesRouting(store, BASE)).toBe(true)

    const settings = store.getSettings()
    expect(resolveTuiAgentLaunchEnv('pi', settings)).toMatchObject({ APIMES_KEY: 'sk-test' })
    expect(resolveTuiAgentLaunchEnv('pi', settings)).not.toHaveProperty('MES_APIMES_KEY')
    expect(resolveTuiAgentLaunchEnv('openclaude', settings)).toMatchObject({
      APIMES_MODEL: 'gpt-test'
    })
    expect(resolveTuiAgentLaunchEnv('openclaude', settings)).not.toHaveProperty('MES_APIMES_MODEL')
    const codexArgs = currentUserArgs(settings, 'codex')
    expect(codexArgs).toContain('--search')
    expect(codexArgs).toContain('-c model_provider=apimes')
    expect(codexArgs).toContain('env_key=APIMES_KEY')
    expect(codexArgs).not.toContain('mes_apimes')
    expect(migrateLegacyApimesRouting(store, BASE)).toBe(false)
  })

  it('keeps a value already saved under the current name', () => {
    const store = memoryStore(getDefaultSettings('/home/user'))
    applyMutations(store, () => [
      apimesEnvSet('pi', 'APIMES_KEY', 'sk-current'),
      apimesEnvSet('pi', 'MES_APIMES_KEY', 'sk-old')
    ])

    migrateLegacyApimesRouting(store, BASE)

    const env = resolveTuiAgentLaunchEnv('pi', store.getSettings())
    expect(env.APIMES_KEY).toBe('sk-current')
    expect(env).not.toHaveProperty('MES_APIMES_KEY')
  })

  it('leaves settings without old names untouched', () => {
    const store = memoryStore(getDefaultSettings('/home/user'))
    applyMutations(store, () => [apimesEnvRemove('pi', 'APIMES_KEY')])
    const before = store.getSettings()

    expect(migrateLegacyApimesRouting(store, BASE)).toBe(false)
    expect(store.getSettings()).toBe(before)
  })
})

describe('settings keys saved before the APIMes rename', () => {
  it('loads the old keys under the current names', () => {
    expect(withApimesSettingsRenamed({ mesChinaMirrors: false, mesOpenAtLogin: true })).toEqual({
      apimesChinaMirrors: false,
      apimesOpenAtLogin: true
    })
  })

  it('prefers a value saved under the current name and adds nothing when unset', () => {
    expect(
      withApimesSettingsRenamed({ mesChinaMirrors: false, apimesChinaMirrors: true })
    ).toEqual({ apimesChinaMirrors: true })
    expect(withApimesSettingsRenamed({})).toEqual({})
    expect(withApimesSettingsRenamed(undefined)).toBeUndefined()
  })
})
