// APIMes fork layer (docs/apimes/FORK.md): Goose 1.61 reads custom providers from
// <config dir>/custom_providers/<id>.json (declarative_providers.rs), whose `api_key_env` it resolves
// from the environment first, and starts on GOOSE_PROVIDER / GOOSE_MODEL (it refuses a session with
// no model). Signing in writes `custom_apimes` (Goose's OpenAI engine at APIMes's /v1, which sends
// GPT models over Responses and the rest over Chat Completions), then points Goose's launch
// environment at it; its ACP lists the models by id and switches them per chat. Sign-out removes
// the variables, then the file. The config dir follows Goose's paths.rs: GOOSE_PATH_ROOT/config,
// else %APPDATA%\Block\goose\config on Windows and $XDG_CONFIG_HOME/goose (~/.config/goose) elsewhere.
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { AgentLaunchSettingsMutation } from '../../../shared/agent-launch/choices/agent-launch-settings'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import { APIMES_KEY_ENV, trimBaseUrl } from '../../../shared/apimes/apimes/apimes-agent-routing'
import {
  apimesEnvRemove,
  apimesEnvSet
} from '../../../shared/apimes/apimes/apimes-agent-env-mutations'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { ApimesModel } from './apimes-model-catalog'
import { writeText } from './apimes-agent-config-files'

type Env = Readonly<Record<string, string | undefined>>

const AGENT = 'goose'
export const GOOSE_APIMES_PROVIDER = 'custom_apimes'
export const GOOSE_PROVIDER_ENV = 'GOOSE_PROVIDER'
export const GOOSE_MODEL_ENV = 'GOOSE_MODEL'
/** APIMes's list carries no context size; Goose needs one per model. */
const GOOSE_CONTEXT_LIMIT = 200_000

const absolute = (value: string | undefined): string | null =>
  value?.trim() && isAbsolute(value.trim()) ? value.trim() : null

export function gooseApimesProviderPath(
  env: Env = process.env,
  home = homedir(),
  platform: NodeJS.Platform = process.platform
): string {
  const root = absolute(env.GOOSE_PATH_ROOT)
  const configDir = root
    ? join(root, 'config')
    : platform === 'win32'
      ? join(env.APPDATA?.trim() || join(home, 'AppData', 'Roaming'), 'Block', 'goose', 'config')
      : join(absolute(env.XDG_CONFIG_HOME) ?? join(home, '.config'), 'goose')
  return join(configDir, 'custom_providers', `${GOOSE_APIMES_PROVIDER}.json`)
}

export function gooseApimesProvider(baseUrl: string, models: readonly ApimesModel[]) {
  return {
    name: GOOSE_APIMES_PROVIDER,
    engine: 'openai',
    display_name: 'APIMes',
    api_key_env: APIMES_KEY_ENV,
    base_url: `${trimBaseUrl(baseUrl)}/v1`,
    models: models.map((model) => ({ name: model.id, context_limit: GOOSE_CONTEXT_LIMIT })),
    dynamic_models: false,
    supports_streaming: true
  }
}

export async function writeGooseApimesProvider(
  baseUrl: string,
  models: readonly ApimesModel[],
  path = gooseApimesProviderPath()
): Promise<void> {
  await writeText(path, `${JSON.stringify(gooseApimesProvider(baseUrl, models), null, 2)}\n`)
}

export async function removeGooseApimesProvider(path = gooseApimesProviderPath()): Promise<void> {
  await rm(path, { force: true })
}

/** The variables still to set; call only once the provider file lists `models`. Goose's starting
 *  model stays while the plan offers it. */
export function gooseApimesEnvSet(
  settings: GlobalSettings,
  models: readonly ApimesModel[]
): AgentLaunchSettingsMutation[] {
  const env = resolveTuiAgentLaunchEnv(AGENT, settings)
  const first = models[0]?.id
  if (!first) {
    return []
  }
  const keep = env[GOOSE_PROVIDER_ENV] === GOOSE_APIMES_PROVIDER
  const current = env[GOOSE_MODEL_ENV]
  const model = keep && current && models.some((entry) => entry.id === current) ? current : first
  return [
    ...(keep ? [] : [apimesEnvSet(AGENT, GOOSE_PROVIDER_ENV, GOOSE_APIMES_PROVIDER)]),
    ...(model !== current ? [apimesEnvSet(AGENT, GOOSE_MODEL_ENV, model)] : [])
  ]
}

/** Removes the variables only while Goose still starts on APIMes. */
export function gooseApimesEnvRemove(settings: GlobalSettings): AgentLaunchSettingsMutation[] {
  const env = resolveTuiAgentLaunchEnv(AGENT, settings)
  if (env[GOOSE_PROVIDER_ENV] !== GOOSE_APIMES_PROVIDER) {
    return []
  }
  return [apimesEnvRemove(AGENT, GOOSE_PROVIDER_ENV), apimesEnvRemove(AGENT, GOOSE_MODEL_ENV)]
}
