// APIMes fork layer (docs/apimes/FORK.md): APIMes in GitHub Copilot CLI's providers.json, alongside
// apimes-agent-config-files-more.ts. Copilot 1.0 (`copilot help environment`, docs "CLI
// configuration directory"): the file lives at COPILOT_PROVIDERS_CONFIG, else
// <COPILOT_HOME or ~/.copilot>/providers.json; it never expands `$VAR`, but a provider's
// `apiKeyCommand` runs before each request and its output is the key, so the key stays in
// APIMES_KEY, which signing in puts in Copilot's launch environment. Each provider has one API,
// so APIMes is one provider per protocol (APIMES_PROTOCOL_PROVIDERS); ACP lists every model as
// `<provider>/<id>`, and custom providers need no GitHub sign-in. Sign-out removes the entries.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { APIMES_KEY_ENV, trimBaseUrl } from '../../../shared/apimes/apimes/apimes-agent-routing'
import {
  APIMES_PROTOCOL_PROVIDERS,
  type ApimesProtocol
} from '../../../shared/apimes/apimes/apimes-agent-wiring'
import type { ApimesModel } from './apimes-model-catalog'
import { writeText } from './apimes-agent-config-files'
import { edited, isRecord, readJsonObject } from './apimes-agent-config-files-more'

type Env = Readonly<Record<string, string | undefined>>

export function copilotProvidersPath(env: Env = process.env, home = homedir()): string {
  return (
    env.COPILOT_PROVIDERS_CONFIG?.trim() ||
    join(env.COPILOT_HOME?.trim() || join(home, '.copilot'), 'providers.json')
  )
}

/** Prints the launch environment's key: through the shell Copilot runs it with (cmd on Windows, which
 *  PowerShell also runs as a command; sh elsewhere). */
export function copilotKeyCommand(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32'
    ? `cmd /d /s /c "echo %${APIMES_KEY_ENV}%"`
    : `printenv ${APIMES_KEY_ENV}`
}

const OWN_PROVIDERS = new Set<string>(Object.values(APIMES_PROTOCOL_PROVIDERS))
const isOwnProvider = (entry: unknown): boolean =>
  isRecord(entry) && typeof entry.name === 'string' && OWN_PROVIDERS.has(entry.name)
const isOwnModel = (entry: unknown): boolean =>
  isRecord(entry) && typeof entry.provider === 'string' && OWN_PROVIDERS.has(entry.provider)

/** Copilot's Anthropic client appends `/v1/messages` itself; its OpenAI client takes the `/v1` URL. */
export function copilotApimesEntries(
  baseUrl: string,
  models: readonly ApimesModel[],
  platform: NodeJS.Platform = process.platform
) {
  const used = new Set<ApimesProtocol>(models.map((model) => model.protocol))
  const provider = (protocol: ApimesProtocol) => ({
    name: APIMES_PROTOCOL_PROVIDERS[protocol],
    type: protocol === 'messages' ? 'anthropic' : 'openai',
    baseUrl: protocol === 'messages' ? trimBaseUrl(baseUrl) : `${trimBaseUrl(baseUrl)}/v1`,
    ...(protocol === 'responses' ? { wireApi: 'responses' } : {}),
    apiKeyCommand: copilotKeyCommand(platform)
  })
  return {
    providers: (['messages', 'responses', 'chat'] as const)
      .filter((p) => used.has(p))
      .map(provider),
    models: models.map((model) => ({
      id: model.id,
      provider: APIMES_PROTOCOL_PROVIDERS[model.protocol],
      name: model.label
    }))
  }
}

function withCopilotEntries(
  text: string,
  data: Record<string, unknown>,
  entries: { providers: readonly object[]; models: readonly object[] }
): string {
  let next = text
  for (const [key, own] of [
    ['providers', isOwnProvider],
    ['models', isOwnModel]
  ] as const) {
    const current = data[key]
    const kept = Array.isArray(current) ? current.filter((entry) => !own(entry)) : []
    const list = [...kept, ...entries[key]]
    if (list.length > 0 || Array.isArray(current)) {
      next = edited(next, [key], list)
    }
  }
  return next
}

export async function writeCopilotApimesModels(
  baseUrl: string,
  models: readonly ApimesModel[],
  path = copilotProvidersPath()
): Promise<void> {
  const file = (await readJsonObject(path)) ?? { text: '', data: {} }
  await writeText(
    path,
    withCopilotEntries(file.text, file.data, copilotApimesEntries(baseUrl, models))
  )
}

export async function removeCopilotApimesModels(path = copilotProvidersPath()): Promise<void> {
  const file = await readJsonObject(path)
  const listed = (key: 'providers' | 'models', own: (entry: unknown) => boolean) => {
    const list = file?.data[key]
    return Array.isArray(list) && list.some(own)
  }
  if (!file || (!listed('providers', isOwnProvider) && !listed('models', isOwnModel))) {
    return
  }
  await writeText(path, withCopilotEntries(file.text, file.data, { providers: [], models: [] }))
}
