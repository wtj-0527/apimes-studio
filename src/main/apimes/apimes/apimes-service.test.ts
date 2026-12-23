import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ClineConfig from './apimes-cline-config'
import type * as GooseConfig from './apimes-goose-config'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { getDefaultSettings } from '../../../shared/orca-profiles/constants'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import { projectAgentLaunchSettings } from '../../../shared/agent-launch/choices/agent-launch-settings'

const fetchMock = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ net: { fetch: fetchMock } }))
const piModels = vi.hoisted(() => ({
  write: vi.fn(async (_baseUrl: string, _models: unknown) => {}),
  remove: vi.fn(async () => {})
}))
vi.mock('./apimes-agent-providers', () => ({
  refreshApimesAgentConfigs: async (baseUrl: string, load: () => Promise<unknown>) => {
    const models = await load().catch(() => null)
    if (models) {
      await piModels.write(baseUrl, models)
    }
    return models
  },
  removeApimesAgentConfigs: piModels.remove
}))
const clineFile = vi.hoisted(() => ({
  write: vi.fn(async (_baseUrl: string) => {}),
  remove: vi.fn(async () => {})
}))
const gooseFile = vi.hoisted(() => ({
  write: vi.fn(async (_baseUrl: string, _models: unknown) => {}),
  remove: vi.fn(async () => {})
}))
vi.mock('./apimes-goose-config', async (importActual) => ({
  ...(await importActual<typeof GooseConfig>()),
  writeGooseApimesProvider: gooseFile.write,
  removeGooseApimesProvider: gooseFile.remove
}))
const dshOverlay = vi.hoisted(() => ({
  route: vi.fn(async (_baseUrl: string, _models: unknown, _settings: unknown) => {}),
  unroute: vi.fn(async (_settings: unknown) => {})
}))
vi.mock('./apimes-dsh-overlay', () => ({
  routeDsh: dshOverlay.route,
  unrouteDsh: dshOverlay.unroute
}))
vi.mock('./apimes-cline-config', async (importActual) => ({
  ...(await importActual<typeof ClineConfig>()),
  writeClineApimesSettings: clineFile.write,
  removeClineApimesSettings: clineFile.remove
}))

import {
  apimesStatus,
  connectApimes,
  disconnectApimes,
  pollApimesDeviceLogin,
  readApimesUsage,
  signOutApimes,
  startApimesDeviceLogin
} from './apimes-service'
import { apimesCodexExecRoute } from './apimes-codex-exec-route'
import { clineApimesSettingsPath } from './apimes-cline-config'

const BASE = 'https://apimes.example'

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

function codexUserArgs(settings: GlobalSettings): string {
  const projected = projectAgentLaunchSettings(settings, process.platform)
  return (
    projected.agentChoices?.userArgs.codex ??
    projected.agentPermission?.userArgs.codex ??
    projected.agentDefaultArgs.codex ??
    ''
  )
}

function json(status: number, body: unknown) {
  return { status, text: async () => JSON.stringify(body) }
}

describe('APIMes service', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    piModels.write.mockClear()
    piModels.remove.mockClear()
    clineFile.write.mockClear()
    clineFile.remove.mockClear()
    gooseFile.write.mockClear()
    gooseFile.remove.mockClear()
    dshOverlay.route.mockClear()
    dshOverlay.unroute.mockClear()
  })

  it('routes Claude Code, Agent Teams, Codex and Pi through APIMes and removes it again', () => {
    const store = memoryStore(getDefaultSettings('/home/test'))
    const before = store.getSettings()
    const status = connectApimes(store, 'sk-test-12345678', BASE)
    expect(status).toEqual({
      connected: true,
      baseUrl: BASE,
      keyHint: 'sk-••••5678',
      codexRouted: true
    })
    const settings = store.getSettings()
    expect(resolveTuiAgentLaunchEnv('claude', settings)).toMatchObject({
      ANTHROPIC_BASE_URL: BASE,
      ANTHROPIC_AUTH_TOKEN: 'sk-test-12345678'
    })
    expect(resolveTuiAgentLaunchEnv('claude-agent-teams', settings)).toMatchObject({
      ANTHROPIC_BASE_URL: BASE,
      ANTHROPIC_AUTH_TOKEN: 'sk-test-12345678'
    })
    for (const agent of ['codex', 'pi']) {
      expect(resolveTuiAgentLaunchEnv(agent, settings)).toMatchObject({
        APIMES_KEY: 'sk-test-12345678'
      })
    }
    expect(codexUserArgs(settings)).toContain(
      'model_providers.apimes.base_url=https://apimes.example/v1'
    )

    const route = apimesCodexExecRoute(settings, BASE)
    expect(route?.env).toEqual({ APIMES_KEY: 'sk-test-12345678' })
    expect(route?.args.join(' ')).toBe(
      codexUserArgs(settings).slice(codexUserArgs(settings).indexOf('-c model_provider=apimes'))
    )

    expect(disconnectApimes(store, BASE)).toEqual({
      connected: false,
      baseUrl: BASE,
      keyHint: null,
      codexRouted: false
    })
    const after = store.getSettings()
    expect(resolveTuiAgentLaunchEnv('claude', after)).toEqual(
      resolveTuiAgentLaunchEnv('claude', before)
    )
    for (const agent of ['claude-agent-teams', 'codex', 'pi']) {
      expect(resolveTuiAgentLaunchEnv(agent, after)).toEqual(
        resolveTuiAgentLaunchEnv(agent, before)
      )
    }
    expect(codexUserArgs(after)).toBe(codexUserArgs(before))
    expect(apimesCodexExecRoute(after, BASE)).toBeNull()
  })

  it('reports signed out for a Claude endpoint that is not APIMes', () => {
    const store = memoryStore(getDefaultSettings('/home/test'))
    connectApimes(store, 'sk-test-12345678', 'https://elsewhere.example')
    expect(apimesStatus(store.getSettings(), BASE).connected).toBe(false)
  })

  it('signs in with the device flow', async () => {
    const store = memoryStore(getDefaultSettings('/home/test'))
    fetchMock.mockResolvedValueOnce(
      json(200, {
        device_code: 'dc',
        user_code: 'BCDF-GHJK',
        verification_uri: `${BASE}/device`,
        verification_uri_complete: `${BASE}/device?user_code=BCDF-GHJK`,
        expires_in: 600,
        interval: 5
      })
    )
    const code = await startApimesDeviceLogin(BASE)
    expect(code).toMatchObject({ deviceCode: 'dc', userCode: 'BCDF-GHJK', interval: 5 })
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE}/api/v1/public/tokenplan/device/code`)

    fetchMock.mockResolvedValueOnce(json(400, { error: 'authorization_pending' }))
    expect(await pollApimesDeviceLogin(store, 'dc', BASE)).toEqual({ state: 'pending' })
    fetchMock.mockResolvedValueOnce(json(400, { error: 'access_denied' }))
    expect(await pollApimesDeviceLogin(store, 'dc', BASE)).toEqual({ state: 'denied' })
    fetchMock.mockResolvedValueOnce(json(200, { api_key: 'sk-approved-0001' }))
    fetchMock.mockResolvedValueOnce(
      json(200, {
        data: [
          { id: 'claude-opus-5-5', owned_by: 'anthropic' },
          { id: 'gpt-6-sol', owned_by: 'openai' }
        ]
      })
    )
    const approved = await pollApimesDeviceLogin(store, 'dc', BASE)
    expect(approved).toMatchObject({ state: 'approved', status: { connected: true } })
    expect(apimesStatus(store.getSettings(), BASE).keyHint).toBe('sk-••••0001')
    // Pi's APIMes provider gets the key's models, each with its protocol.
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(`${BASE}/v1/models`)
    expect(piModels.write).toHaveBeenCalledWith(BASE, [
      { id: 'claude-opus-5-5', label: 'claude-opus-5-5', protocol: 'messages' },
      { id: 'gpt-6-sol', label: 'gpt-6-sol', protocol: 'responses' }
    ])
    // Cline's settings file comes first, then its launch environment points at it.
    expect(clineFile.write).toHaveBeenCalledWith(BASE)
    expect(resolveTuiAgentLaunchEnv('cline', store.getSettings())).toMatchObject({
      CLINE_PROVIDER: 'openai-compatible',
      CLINE_API_KEY: 'sk-approved-0001',
      CLINE_PROVIDER_SETTINGS_PATH: clineApimesSettingsPath()
    })
    // Goose starts on its custom_apimes provider once the file lists the models.
    expect(gooseFile.write).toHaveBeenCalledWith(BASE, expect.any(Array))
    expect(dshOverlay.route).toHaveBeenCalledWith(BASE, expect.any(Array), expect.anything())
    expect(resolveTuiAgentLaunchEnv('goose', store.getSettings())).toMatchObject({
      GOOSE_PROVIDER: 'custom_apimes',
      GOOSE_MODEL: 'claude-opus-5-5',
      APIMES_KEY: 'sk-approved-0001'
    })
  })

  it('leaves Cline unrouted when its settings file cannot be written', async () => {
    const store = memoryStore(getDefaultSettings('/home/test'))
    clineFile.write.mockRejectedValueOnce(new Error('read-only'))
    fetchMock.mockResolvedValueOnce(json(200, { api_key: 'sk-approved-0001' }))
    fetchMock.mockResolvedValueOnce(json(200, { data: [] }))
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {})
    await pollApimesDeviceLogin(store, 'dc', BASE)
    expect(resolveTuiAgentLaunchEnv('cline', store.getSettings())).not.toHaveProperty(
      'CLINE_API_KEY'
    )
  })

  it('removes Cline routing at sign-out, then its settings file', async () => {
    const store = memoryStore(getDefaultSettings('/home/test'))
    fetchMock.mockResolvedValueOnce(json(200, { api_key: 'sk-approved-0001' }))
    fetchMock.mockResolvedValueOnce(json(200, { data: [] }))
    await pollApimesDeviceLogin(store, 'dc', BASE)
    fetchMock.mockResolvedValueOnce(json(200, { revoked: true }))
    await signOutApimes(store, BASE)
    const env = resolveTuiAgentLaunchEnv('cline', store.getSettings())
    for (const name of ['CLINE_PROVIDER', 'CLINE_API_KEY', 'CLINE_PROVIDER_SETTINGS_PATH']) {
      expect(env).not.toHaveProperty(name)
    }
    expect(clineFile.remove).toHaveBeenCalledTimes(1)
    expect(gooseFile.remove).toHaveBeenCalledTimes(1)
    expect(dshOverlay.unroute).toHaveBeenCalledTimes(1)
  })

  it('surfaces APIMes error descriptions', async () => {
    const store = memoryStore(getDefaultSettings('/home/test'))
    fetchMock.mockResolvedValueOnce(
      json(500, { error: 'server_error', error_description: 'try later' })
    )
    await expect(pollApimesDeviceLogin(store, 'dc', BASE)).rejects.toThrow('try later')
  })

  it('signs out by revoking this device key at APIMes, then locally', async () => {
    const store = memoryStore(getDefaultSettings('/home/test'))
    connectApimes(store, 'sk-device-00001234', BASE)
    fetchMock.mockResolvedValueOnce(json(200, { revoked: true }))
    expect(await signOutApimes(store, BASE)).toMatchObject({ connected: false, keyHint: null })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe(`${BASE}/api/v1/public/tokenplan/device/revoke`)
    expect(init).toMatchObject({
      method: 'POST',
      headers: { authorization: 'Bearer sk-device-00001234' }
    })
    expect(piModels.remove).toHaveBeenCalledTimes(1)
  })

  it('still signs out locally when APIMes is unreachable or the key is not a device key', async () => {
    const store = memoryStore(getDefaultSettings('/home/test'))
    connectApimes(store, 'sk-pasted-00001234', BASE)
    fetchMock.mockResolvedValueOnce(json(404, { error: 'invalid_token' }))
    expect((await signOutApimes(store, BASE)).connected).toBe(false)

    connectApimes(store, 'sk-device-00001234', BASE)
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    expect((await signOutApimes(store, BASE)).connected).toBe(false)

    fetchMock.mockClear()
    expect((await signOutApimes(store, BASE)).connected).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('tells the user to sign in again once the device was revoked', async () => {
    const store = memoryStore(getDefaultSettings('/home/test'))
    connectApimes(store, 'sk-device-00001234', BASE)
    fetchMock.mockResolvedValueOnce(json(401, { error: { message: 'api key is not active' } }))
    await expect(readApimesUsage(store, BASE)).rejects.toThrow(/signed out .* Sign in again/)
  })
})
