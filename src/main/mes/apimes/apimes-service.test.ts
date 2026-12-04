import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { getDefaultSettings } from '../../../shared/orca-profiles/constants'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import { projectAgentLaunchSettings } from '../../../shared/agent-launch/choices/agent-launch-settings'

const fetchMock = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ net: { fetch: fetchMock } }))

import {
  apimesStatus,
  connectApimes,
  disconnectApimes,
  pollApimesDeviceLogin,
  readApimesUsage,
  signOutApimes,
  startApimesDeviceLogin
} from './apimes-service'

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
  beforeEach(() => fetchMock.mockReset())

  it('routes Claude Code and Codex through APIMes and removes it again', () => {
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
    expect(resolveTuiAgentLaunchEnv('codex', settings)).toMatchObject({
      MES_APIMES_KEY: 'sk-test-12345678'
    })
    expect(codexUserArgs(settings)).toContain(
      'model_providers.mes_apimes.base_url=https://apimes.example/v1'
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
    expect(resolveTuiAgentLaunchEnv('codex', after)).toEqual(
      resolveTuiAgentLaunchEnv('codex', before)
    )
    expect(codexUserArgs(after)).toBe(codexUserArgs(before))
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
    const approved = await pollApimesDeviceLogin(store, 'dc', BASE)
    expect(approved).toMatchObject({ state: 'approved', status: { connected: true } })
    expect(apimesStatus(store.getSettings(), BASE).keyHint).toBe('sk-••••0001')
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
