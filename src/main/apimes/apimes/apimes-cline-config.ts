// APIMes fork layer (docs/apimes/FORK.md): Cline 3.0 has no key reference in its config, but its ACP and
// CLI read the provider, key and provider settings file from the environment (CLINE_PROVIDER,
// CLINE_API_KEY, CLINE_PROVIDER_SETTINGS_PATH; checked on 3.0.76). Signing in writes an APIMes-only
// settings file beside Cline's own (`openai-compatible` at APIMes's `/v1`, no key) and then points
// Cline's launch environment at it with the key, so the user's providers.json stays as it was.
// The file is written before the variables are set and outlives them at sign-out: without it,
// Cline's openai-compatible default would send the key to api.openai.com.
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentLaunchSettingsMutation } from '../../../shared/agent-launch/choices/agent-launch-settings'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import { trimBaseUrl } from '../../../shared/apimes/apimes/apimes-agent-routing'
import {
  apimesEnvRemove,
  apimesEnvSet
} from '../../../shared/apimes/apimes/apimes-agent-env-mutations'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { writeText } from './apimes-agent-config-files'

type Env = Readonly<Record<string, string | undefined>>

const AGENT = 'cline'
const PROVIDER = 'openai-compatible'
export const CLINE_PROVIDER_ENV = 'CLINE_PROVIDER'
export const CLINE_KEY_ENV = 'CLINE_API_KEY'
export const CLINE_SETTINGS_ENV = 'CLINE_PROVIDER_SETTINGS_PATH'

export function clineApimesSettingsPath(env: Env = process.env, home = homedir()): string {
  return join(
    env.CLINE_DIR?.trim() || join(home, '.cline'),
    'data',
    'settings',
    'apimes-providers.json'
  )
}

/** Cline's providers.json shape (version 1); it skips an entry without `updatedAt`. */
export function clineApimesSettings(baseUrl: string, now = new Date()) {
  return {
    version: 1,
    lastUsedProvider: PROVIDER,
    modes: {},
    providers: {
      [PROVIDER]: {
        settings: { provider: PROVIDER, baseUrl: `${trimBaseUrl(baseUrl)}/v1` },
        updatedAt: now.toISOString(),
        tokenSource: 'manual'
      }
    }
  }
}

export async function writeClineApimesSettings(
  baseUrl: string,
  path = clineApimesSettingsPath()
): Promise<void> {
  await writeText(path, `${JSON.stringify(clineApimesSettings(baseUrl), null, 2)}\n`)
}

export async function removeClineApimesSettings(path = clineApimesSettingsPath()): Promise<void> {
  await rm(path, { force: true })
}

/** The variables still to set; call only once the settings file is written. */
export function clineApimesEnvSet(
  settings: GlobalSettings,
  key: string,
  path = clineApimesSettingsPath()
): AgentLaunchSettingsMutation[] {
  const env = resolveTuiAgentLaunchEnv(AGENT, settings)
  const wanted: [string, string][] = [
    [CLINE_SETTINGS_ENV, path],
    [CLINE_PROVIDER_ENV, PROVIDER],
    [CLINE_KEY_ENV, key]
  ]
  return wanted
    .filter(([name, value]) => env[name] !== value)
    .map(([name, value]) => apimesEnvSet(AGENT, name, value))
}

/** Removes the variables only while they still point at APIMes's settings file. */
export function clineApimesEnvRemove(
  settings: GlobalSettings,
  path = clineApimesSettingsPath()
): AgentLaunchSettingsMutation[] {
  const env = resolveTuiAgentLaunchEnv(AGENT, settings)
  if (env[CLINE_SETTINGS_ENV] !== path) {
    return []
  }
  return [CLINE_KEY_ENV, CLINE_PROVIDER_ENV, CLINE_SETTINGS_ENV].map((name) =>
    apimesEnvRemove(AGENT, name)
  )
}
