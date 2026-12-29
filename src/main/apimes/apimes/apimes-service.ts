// APIMes fork layer (see docs/apimes/FORK.md and shared/apimes/apimes/apimes-agent-routing.ts).
// Signs in with APIMes (device authorization, RFC 8628 shape), reads Token Plan usage, and keeps
// every agent's APIMes routing (apimes-routing-settings.ts) and model list in step with the key.
import { hostname } from 'node:os'
import { net } from 'electron'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import {
  apimesBaseUrl,
  parseApimesUsage,
  readApimesKey,
  type ApimesDeviceCode,
  type ApimesDevicePoll,
  type ApimesStatus,
  type ApimesUsage
} from '../../../shared/apimes/apimes/apimes-agent-routing'
import { signedInAgain, type OwedDeviceKey } from '../../orca-profiles/cloud-auth/owed-sign-outs'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { currentDeviceOs } from './apimes-device-os'
import { apimesMachineId } from './apimes-machine-id'
import { parseApimesModels, type ApimesModel } from './apimes-model-catalog'
import { refreshApimesAgentConfigs, removeApimesAgentConfigs } from './apimes-agent-providers'
import { opencodeApimesConfig, opencodeApimesEnvSet } from './apimes-opencode-config'
import {
  gooseApimesEnvSet,
  removeGooseApimesProvider,
  writeGooseApimesProvider
} from './apimes-goose-config'
import {
  clineApimesEnvSet,
  removeClineApimesSettings,
  writeClineApimesSettings
} from './apimes-cline-config'
import { openclaudeModelEnvSet } from './apimes-openclaude-model'
import { routeDsh, unrouteDsh } from './apimes-dsh-overlay'
import {
  applyMutations,
  connectApimes,
  disconnectApimes,
  type ApimesSettingsStore
} from './apimes-routing-settings'

const DEVICE_CODE_PATH = '/api/v1/public/tokenplan/device/code'
const DEVICE_TOKEN_PATH = '/api/v1/public/tokenplan/device/token'
const DEVICE_REVOKE_PATH = '/api/v1/public/tokenplan/device/revoke'
const USAGE_PATH = '/v1/usage'
const MODELS_PATH = '/v1/models'
const REQUEST_TIMEOUT_MS = 20_000

export { apimesBaseUrl }
export {
  apimesStatus,
  connectApimes,
  disconnectApimes,
  type ApimesSettingsStore
} from './apimes-routing-settings'

async function request(
  url: string,
  init: RequestInit
): Promise<{ status: number; body: unknown; text: string }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await net.fetch(url, { ...init, signal: controller.signal })
    const text = await response.text()
    let body: unknown = null
    try {
      body = JSON.parse(text)
    } catch {
      body = null
    }
    return { status: response.status, body, text }
  } catch (error) {
    throw new Error(
      controller.signal.aborted
        ? 'APIMes did not answer in time. Check your network and try again.'
        : `Could not reach APIMes: ${error instanceof Error ? error.message : String(error)}`
    )
  } finally {
    clearTimeout(timer)
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {}
}

function errorMessage(body: unknown, text: string, status: number): string {
  if (body && typeof body === 'object') {
    const record = asRecord(body)
    const nested = record.error
    if (typeof record.error_description === 'string' && record.error_description) {
      return record.error_description
    }
    if (nested && typeof nested === 'object') {
      const message = asRecord(nested).message
      if (typeof message === 'string' && message) {
        return message
      }
    }
    if (typeof record.message === 'string' && record.message) {
      return record.message
    }
  }
  return text.trim().slice(0, 200) || `APIMes answered ${status}.`
}

const JSON_HEADERS = { 'content-type': 'application/json' }

/** Step 1: a device code; the user approves it on the APIMes page. */
export async function startApimesDeviceLogin(baseUrl = apimesBaseUrl()): Promise<ApimesDeviceCode> {
  const { status, body, text } = await request(`${baseUrl}${DEVICE_CODE_PATH}`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      client_name: 'APIMes Studio',
      device_name: hostname().slice(0, 64),
      device_os: await currentDeviceOs(),
      // Signing in again from this machine replaces its earlier device on APIMes.
      machine_id: (await apimesMachineId()) ?? undefined
    })
  })
  const record = asRecord(body)
  if (status < 200 || status >= 300) {
    throw new Error(errorMessage(body, text, status))
  }
  const code: ApimesDeviceCode = {
    deviceCode: String(record.device_code ?? ''),
    userCode: String(record.user_code ?? ''),
    verificationUri: String(record.verification_uri ?? ''),
    verificationUriComplete: String(
      record.verification_uri_complete ?? record.verification_uri ?? ''
    ),
    expiresIn: Number(record.expires_in) || 600,
    interval: Math.max(1, Number(record.interval) || 5)
  }
  if (!code.deviceCode || !code.userCode || !/^https?:\/\//.test(code.verificationUriComplete)) {
    throw new Error('APIMes returned an incomplete sign-in code.')
  }
  return code
}

/** Step 2: one poll; on approval the key is written into the agent launch settings. */
export async function pollApimesDeviceLogin(
  store: ApimesSettingsStore,
  deviceCode: string,
  baseUrl = apimesBaseUrl()
): Promise<ApimesDevicePoll> {
  const { status, body, text } = await request(`${baseUrl}${DEVICE_TOKEN_PATH}`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ device_code: deviceCode })
  })
  const record = asRecord(body)
  if (status >= 200 && status < 300) {
    const key = typeof record.api_key === 'string' ? record.api_key : ''
    if (!key) {
      throw new Error('APIMes approved the sign-in but returned no key.')
    }
    return { state: 'approved', status: await connectChosenKey(store, key, baseUrl) }
  }
  switch (record.error) {
    case 'authorization_pending':
      return { state: 'pending' }
    case 'slow_down':
      return { state: 'slow_down' }
    case 'access_denied':
      return { state: 'denied' }
    case 'expired_token':
      return { state: 'expired' }
    default:
      throw new Error(errorMessage(body, text, status))
  }
}

const connectedKey = (store: ApimesSettingsStore, baseUrl: string): string | null =>
  readApimesKey(resolveTuiAgentLaunchEnv('claude', store.getSettings()), baseUrl)

async function fetchUsage(key: string, baseUrl: string): Promise<ApimesUsage> {
  const { status, body, text } = await request(`${baseUrl}${USAGE_PATH}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${key}` }
  })
  if (status === 401 || status === 403) {
    throw new Error(
      'APIMes no longer accepts this key: the device was signed out on the APIMes Token Plan page or the key was reset. Sign in again.'
    )
  }
  if (status < 200 || status >= 300) {
    throw new Error(errorMessage(body, text, status))
  }
  return parseApimesUsage(body)
}

/** Token Plan usage for the connected key; null when signed out. */
export async function readApimesUsage(
  store: ApimesSettingsStore,
  baseUrl = apimesBaseUrl()
): Promise<ApimesUsage | null> {
  const key = connectedKey(store, baseUrl)
  const usage = key ? await fetchUsage(key, baseUrl) : null
  if (key) {
    void refreshAgentModels(store, key, baseUrl, true)
  }
  return usage
}

/** The key's models, or null when APIMes does not list them. */
const modelsLoader = (key: string, baseUrl: string) => async () => {
  const headers = { authorization: `Bearer ${key}` }
  const { status, body } = await request(`${baseUrl}${MODELS_PATH}`, { method: 'GET', headers })
  return status >= 200 && status < 300 ? parseApimesModels(body) : null
}

async function routeCline(store: ApimesSettingsStore, key: string, baseUrl: string) {
  try {
    await writeClineApimesSettings(baseUrl)
  } catch (error) {
    console.warn('[apimes] Cline was not routed:', error)
    return
  }
  if (connectedKey(store, baseUrl) !== key) {
    return
  }
  applyMutations(store, (settings) => clineApimesEnvSet(settings, key))
}

async function routeGoose(
  store: ApimesSettingsStore,
  baseUrl: string,
  models: readonly ApimesModel[]
) {
  try {
    await writeGooseApimesProvider(baseUrl, models)
  } catch (error) {
    console.warn('[apimes] Goose was not routed:', error)
    return
  }
  applyMutations(store, (settings) => gooseApimesEnvSet(settings, models))
}

/** Puts the key's models in every agent's APIMes config: the config files, OpenCode's inline
 *  config in its launch environment, and OpenClaude's model. */
async function refreshAgentModels(
  store: ApimesSettingsStore,
  key: string,
  baseUrl: string,
  throttled = false
): Promise<void> {
  const models = await refreshApimesAgentConfigs(baseUrl, modelsLoader(key, baseUrl), { throttled })
  // Signed out while they loaded: writing them now would bring the key back.
  if (connectedKey(store, baseUrl) !== key) {
    return
  }
  // Cline takes no model list, so it is routed even when the models did not load.
  if (!throttled || models) {
    await routeCline(store, key, baseUrl)
  }
  if (models && connectedKey(store, baseUrl) === key) {
    await routeGoose(store, baseUrl, models)
    await routeDsh(baseUrl, models, store.getSettings())
    if (connectedKey(store, baseUrl) !== key) {
      return
    }
    applyMutations(store, (settings) => [
      ...opencodeApimesEnvSet(settings, opencodeApimesConfig(baseUrl, models)),
      ...openclaudeModelEnvSet(settings, models)
    ])
  }
}

/** Connects a pasted key after APIMes confirms it. */
export async function connectApimesWithKey(
  store: ApimesSettingsStore,
  apiKey: string,
  baseUrl = apimesBaseUrl()
): Promise<ApimesStatus> {
  const key = apiKey.trim()
  await fetchUsage(key, baseUrl)
  return connectChosenKey(store, key, baseUrl)
}

async function connectChosenKey(
  store: ApimesSettingsStore,
  key: string,
  baseUrl: string
): Promise<ApimesStatus> {
  await clearing
  // Before the key is in the settings, where an earlier sign-out of it would take it away again.
  await signedInAgain(getProfileUserDataPath(), key)
  const connected = connectApimes(store, key, baseUrl)
  await refreshAgentModels(store, key, baseUrl)
  return connected
}

let clearing: Promise<void> = Promise.resolve()

/** What agents read beside their launch settings, cleared once those no longer point at it. */
async function clearAgentConfigs(store: ApimesSettingsStore): Promise<void> {
  await removeApimesAgentConfigs().catch(() => undefined)
  await removeClineApimesSettings().catch(() => undefined)
  await removeGooseApimesProvider().catch(() => undefined)
  await unrouteDsh(store.getSettings()).catch(() => undefined)
}

/** Forgets this device's key at once and answers how to end it on APIMes; null when signed out. */
export function takeApimesDeviceKey(
  store: ApimesSettingsStore,
  baseUrl = apimesBaseUrl()
): OwedDeviceKey | null {
  const key = connectedKey(store, baseUrl)
  if (!key) {
    return null
  }
  disconnectApimes(store, baseUrl)
  clearing = clearing.then(() => clearAgentConfigs(store))
  return { revokeEndpoint: `${baseUrl}${DEVICE_REVOKE_PATH}`, key }
}

/** Forgets `key`, which APIMes says was signed out, unless the user signed in again since. */
export function forgetApimesDeviceKey(store: ApimesSettingsStore, key: string): void {
  if (connectedKey(store, apimesBaseUrl()) === key) {
    takeApimesDeviceKey(store)
  }
}
