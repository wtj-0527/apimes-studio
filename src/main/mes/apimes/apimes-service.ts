// Mes fork layer (see docs/mes/FORK.md and shared/mes/apimes/apimes-agent-routing.ts).
// Signs in with APIMes (device authorization, RFC 8628 shape), reads Token Plan usage, and writes
// or removes the APIMes routing in Orca's per-agent launch settings.
import { hostname } from 'node:os'
import { net } from 'electron'
import {
  agentLaunchSettingsMutationUpdates,
  projectAgentLaunchSettings,
  type AgentLaunchSettingsMutation
} from '../../../shared/agent-launch/choices/agent-launch-settings'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import {
  APIMES_DEFAULT_BASE_URL,
  CLAUDE_BASE_URL_ENV,
  CLAUDE_TOKEN_ENV,
  CODEX_KEY_ENV,
  apimesKeyHint,
  parseApimesUsage,
  readApimesKey,
  trimBaseUrl,
  withApimesCodexArgs,
  withoutApimesCodexArgs,
  type ApimesDeviceCode,
  type ApimesDevicePoll,
  type ApimesStatus,
  type ApimesUsage
} from '../../../shared/mes/apimes/apimes-agent-routing'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'

const DEVICE_CODE_PATH = '/api/v1/public/tokenplan/device/code'
const DEVICE_TOKEN_PATH = '/api/v1/public/tokenplan/device/token'
const DEVICE_REVOKE_PATH = '/api/v1/public/tokenplan/device/revoke'
const USAGE_PATH = '/v1/usage'
const REQUEST_TIMEOUT_MS = 20_000

export type ApimesSettingsStore = {
  getSettings: () => GlobalSettings
  updateSettings: (
    updates: Partial<GlobalSettings>,
    options?: { notifyListeners?: boolean }
  ) => GlobalSettings
}

/** Self-hosted testing may point Mes at another APIMes; production uses www.apimes.com. */
export function apimesBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return trimBaseUrl(env.MES_APIMES_BASE_URL?.trim() || APIMES_DEFAULT_BASE_URL)
}

export function apimesStatus(settings: GlobalSettings, baseUrl = apimesBaseUrl()): ApimesStatus {
  const key = readApimesKey(resolveTuiAgentLaunchEnv('claude', settings), baseUrl)
  const codexArgs = currentUserArgs(settings, 'codex')
  return {
    connected: key !== null,
    baseUrl,
    keyHint: key ? apimesKeyHint(key) : null,
    codexRouted: codexArgs !== withoutApimesCodexArgs(codexArgs)
  }
}

function currentUserArgs(settings: GlobalSettings, agent: 'codex'): string {
  const projected = projectAgentLaunchSettings(settings, process.platform)
  return (
    projected.agentChoices?.userArgs[agent] ??
    projected.agentPermission?.userArgs[agent] ??
    projected.agentDefaultArgs[agent] ??
    ''
  )
}

/** The mutation Orca's own Arguments field would send on this host for the user's text. */
function userArgsMutation(settings: GlobalSettings, value: string): AgentLaunchSettingsMutation {
  const projected = projectAgentLaunchSettings(settings, process.platform)
  if (projected.agentChoices) {
    return { type: 'launch-choices', agent: 'codex', userArgs: value }
  }
  if (projected.agentPermission) {
    return { type: 'user-arguments', agent: 'codex', value }
  }
  return { type: 'arguments', agent: 'codex', value }
}

function applyMutations(
  store: ApimesSettingsStore,
  mutations: (settings: GlobalSettings) => AgentLaunchSettingsMutation[]
): GlobalSettings {
  for (const mutation of mutations(store.getSettings())) {
    store.updateSettings(
      agentLaunchSettingsMutationUpdates(store.getSettings(), mutation, process.platform),
      { notifyListeners: true }
    )
  }
  return store.getSettings()
}

/** Routes Claude Code and Codex through APIMes with `apiKey`. */
export function connectApimes(
  store: ApimesSettingsStore,
  apiKey: string,
  baseUrl = apimesBaseUrl()
): ApimesStatus {
  const key = apiKey.trim()
  if (!key) {
    throw new Error('The APIMes key is empty.')
  }
  const settings = applyMutations(store, (current) => [
    { type: 'environment-set', agent: 'claude', name: CLAUDE_BASE_URL_ENV, value: baseUrl },
    { type: 'environment-set', agent: 'claude', name: CLAUDE_TOKEN_ENV, value: key },
    { type: 'environment-set', agent: 'codex', name: CODEX_KEY_ENV, value: key },
    userArgsMutation(current, withApimesCodexArgs(currentUserArgs(current, 'codex'), baseUrl))
  ])
  return apimesStatus(settings, baseUrl)
}

/** Removes the APIMes routing and key; the user's own launch settings stay as they were. */
export function disconnectApimes(
  store: ApimesSettingsStore,
  baseUrl = apimesBaseUrl()
): ApimesStatus {
  const settings = applyMutations(store, (current) => {
    const claudeEnv = resolveTuiAgentLaunchEnv('claude', current)
    const routed = readApimesKey(claudeEnv, baseUrl) !== null
    const codexArgs = currentUserArgs(current, 'codex')
    const ownCodexArgs = withoutApimesCodexArgs(codexArgs)
    return [
      ...(routed
        ? ([
            { type: 'environment-remove', agent: 'claude', name: CLAUDE_BASE_URL_ENV },
            { type: 'environment-remove', agent: 'claude', name: CLAUDE_TOKEN_ENV }
          ] as const)
        : []),
      ...(CODEX_KEY_ENV in resolveTuiAgentLaunchEnv('codex', current)
        ? ([{ type: 'environment-remove', agent: 'codex', name: CODEX_KEY_ENV }] as const)
        : []),
      ...(ownCodexArgs !== codexArgs ? [userArgsMutation(current, ownCodexArgs)] : [])
    ]
  })
  return apimesStatus(settings, baseUrl)
}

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
    body: JSON.stringify({ client_name: 'APIMes Studio', device_name: hostname().slice(0, 64) })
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
    return { state: 'approved', status: connectApimes(store, key, baseUrl) }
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
  const key = readApimesKey(resolveTuiAgentLaunchEnv('claude', store.getSettings()), baseUrl)
  return key ? fetchUsage(key, baseUrl) : null
}

/** Connects a pasted key after APIMes confirms it. */
export async function connectApimesWithKey(
  store: ApimesSettingsStore,
  apiKey: string,
  baseUrl = apimesBaseUrl()
): Promise<ApimesStatus> {
  await fetchUsage(apiKey.trim(), baseUrl)
  return connectApimes(store, apiKey, baseUrl)
}

/**
 * Signs this device out: APIMes revokes the device's own key (every device
 * sign-in has one), then the routing is removed locally. A pasted unified key
 * is not a device key and stays valid; a network failure never blocks signing
 * out locally.
 */
export async function signOutApimes(
  store: ApimesSettingsStore,
  baseUrl = apimesBaseUrl()
): Promise<ApimesStatus> {
  const key = readApimesKey(resolveTuiAgentLaunchEnv('claude', store.getSettings()), baseUrl)
  if (key) {
    await request(`${baseUrl}${DEVICE_REVOKE_PATH}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}` }
    }).catch(() => undefined)
  }
  return disconnectApimes(store, baseUrl)
}
