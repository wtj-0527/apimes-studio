// APIMes fork layer (docs/apimes/FORK.md): APIMes entries in the config files of Kimi Code, Qwen Code
// and Command Code, alongside apimes-agent-config-files.ts. As there, the key is never written:
// each entry names APIMES_KEY, which signing in puts in the agent's launch environment, and
// sign-out removes the entries. Each model goes out in its family's protocol (Claude models over
// Messages, GPT models over Responses, the rest over Chat Completions). Read from their sources:
//   Kimi Code 2.9    <KIMI_CODE_HOME or ~/.kimi-code>/config.toml   `[providers.apimes]` and one
//                    `[models."apimes/<id>"]` alias per model (its ACP picker lists the aliases)
//   Qwen Code 0.29   <QWEN_HOME or ~/.qwen>/settings.json   `modelProviders.openai[]` and
//                    `.anthropic[]` entries with `envKey` (ACP lists them as `<id>(<authType>)`)
//   Command Code 1.94  ~/.commandcode/providers.json   `provider.apimes`, `apiKey: {env:…}`
import { homedir } from 'node:os'
import { join } from 'node:path'
import { applyEdits, modify, parse, type ParseError } from 'jsonc-parser'
import { APIMES_KEY_ENV, trimBaseUrl } from '../../../shared/apimes/apimes/apimes-agent-routing'
import { LEGACY_APIMES_LAUNCH_ENV } from '../../../shared/apimes/apimes-legacy-names'
import { PI_APIMES_PROVIDER } from '../../../shared/apimes/apimes/apimes-agent-wiring'
import type { ApimesModel } from './apimes-model-catalog'
import {
  MANAGED_BEGIN,
  MANAGED_END,
  readText,
  withoutManagedBlock,
  writeText
} from './apimes-agent-config-files'

type Env = Readonly<Record<string, string | undefined>>

const tomlString = (value: string): string => JSON.stringify(value)
const v1 = (baseUrl: string): string => `${trimBaseUrl(baseUrl)}/v1`

// --- Kimi Code: a managed block in config.toml. ----------------------------------------------------

/** Kimi requires a context size per model; APIMes's list does not carry one. */
const KIMI_CONTEXT_SIZE = 200_000

const KIMI_PROTOCOL = { messages: 'anthropic', responses: 'openai_responses', chat: 'openai' }

export function kimiConfigPath(env: Env = process.env, home = homedir()): string {
  return join(env.KIMI_CODE_HOME?.trim() || join(home, '.kimi-code'), 'config.toml')
}

/** Kimi strips `/v1` from an Anthropic model's base URL itself, so one `/v1` URL serves all three. */
export function kimiApimesBlock(baseUrl: string, models: readonly ApimesModel[]): string {
  const provider = [
    `[providers.${PI_APIMES_PROVIDER}]`,
    'type = "openai"',
    'display_name = "APIMes"',
    `base_url = ${tomlString(v1(baseUrl))}`,
    `api_key_env = ${tomlString(APIMES_KEY_ENV)}`
  ].join('\n')
  const aliases = models.map((model) =>
    [
      `[models.${tomlString(`${PI_APIMES_PROVIDER}/${model.id}`)}]`,
      `provider = ${tomlString(PI_APIMES_PROVIDER)}`,
      `model = ${tomlString(model.id)}`,
      `display_name = ${tomlString(model.label)}`,
      `max_context_size = ${KIMI_CONTEXT_SIZE}`,
      `protocol = ${tomlString(KIMI_PROTOCOL[model.protocol])}`,
      `capabilities = ${model.protocol === 'chat' ? '["tool_use"]' : '["tool_use", "image_in", "thinking"]'}`
    ].join('\n')
  )
  return [MANAGED_BEGIN, provider, ...aliases, MANAGED_END].join('\n\n')
}

export async function writeKimiApimesModels(
  baseUrl: string,
  models: readonly ApimesModel[],
  path = kimiConfigPath()
): Promise<void> {
  const own = withoutManagedBlock((await readText(path)) ?? '').trimEnd()
  await writeText(path, `${own ? `${own}\n\n` : ''}${kimiApimesBlock(baseUrl, models)}\n`)
}

export async function removeKimiApimesModels(path = kimiConfigPath()): Promise<void> {
  const text = await readText(path)
  if (text === null || !text.includes(MANAGED_BEGIN)) {
    return
  }
  const own = withoutManagedBlock(text).trimEnd()
  await writeText(path, own ? `${own}\n` : '')
}

// --- JSON files the user may have commented (Qwen's settings.json; Command Code reads plain JSON). --

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The file's object, or null when it is absent; a file that is not one is left unchanged. */
export async function readJsonObject(
  path: string
): Promise<{ text: string; data: Record<string, unknown> } | null> {
  const text = await readText(path)
  if (text === null || !text.trim()) {
    return text === null ? null : { text: '', data: {} }
  }
  const errors: ParseError[] = []
  const data: unknown = parse(text, errors, { allowTrailingComma: true })
  if (errors.length > 0 || !isRecord(data)) {
    throw new Error(`${path} is not a JSON object; APIMes left it unchanged.`)
  }
  return { text, data }
}

/** Sets (or, with undefined, removes) one path, keeping the user's comments and layout. */
export function edited(text: string, path: (string | number)[], value: unknown): string {
  const base = text.trim() ? text : '{}\n'
  return applyEdits(
    base,
    modify(base, path, value, { formattingOptions: { insertSpaces: true, tabSize: 2 } })
  )
}

// --- Qwen Code: modelProviders entries that read APIMES_KEY. ----------------------------------

export function qwenSettingsPath(env: Env = process.env, home = homedir()): string {
  return join(env.QWEN_HOME?.trim() || join(home, '.qwen'), 'settings.json')
}

// Entries written before the 12-13 rename name the key's old variable (apimes-legacy-names.ts).
const isOwnQwenEntry = (entry: unknown): boolean =>
  isRecord(entry) &&
  typeof entry.envKey === 'string' &&
  (entry.envKey === APIMES_KEY_ENV || LEGACY_APIMES_LAUNCH_ENV[entry.envKey] === APIMES_KEY_ENV)

/** Qwen's Anthropic client appends `/v1/messages` itself; its OpenAI client takes the `/v1` URL. */
export function qwenApimesEntries(baseUrl: string, models: readonly ApimesModel[]) {
  const entry = (model: ApimesModel, url: string) => ({
    id: model.id,
    name: model.label,
    baseUrl: url,
    envKey: APIMES_KEY_ENV
  })
  return {
    openai: models
      .filter((model) => model.protocol !== 'messages')
      .map((model) => ({
        ...entry(model, v1(baseUrl)),
        ...(model.protocol === 'responses' ? { wireApi: 'responses' } : {})
      })),
    anthropic: models
      .filter((model) => model.protocol === 'messages')
      .map((model) => entry(model, trimBaseUrl(baseUrl)))
  }
}

function withQwenEntries(
  text: string,
  data: Record<string, unknown>,
  entries: Record<'openai' | 'anthropic', readonly object[]>
): string {
  let next = text
  const providers = isRecord(data.modelProviders) ? data.modelProviders : {}
  for (const protocol of ['openai', 'anthropic'] as const) {
    const current = providers[protocol]
    const own = Array.isArray(current) ? current.filter((entry) => !isOwnQwenEntry(entry)) : []
    const list = [...own, ...entries[protocol]]
    if (list.length > 0 || Array.isArray(current)) {
      next = edited(next, ['modelProviders', protocol], list.length > 0 ? list : undefined)
    }
  }
  return next
}

/** The selection Qwen starts with: `security.auth.selectedType`, `model.name`, `model.baseUrl`. */
function qwenSelection(data: Record<string, unknown>) {
  const auth = isRecord(data.security) && isRecord(data.security.auth) ? data.security.auth : {}
  const model = isRecord(data.model) ? data.model : {}
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  return {
    authType: text(auth.selectedType),
    name: text(model.name),
    baseUrl: text(model.baseUrl)
  }
}

const isApimesQwenUrl = (url: string, baseUrl: string) =>
  url !== '' && (url === v1(baseUrl) || url === trimBaseUrl(baseUrl))

/**
 * Qwen's TUI starts with the provider picker (Qwen 会员, ModelStudio, …) unless the settings name a
 * selected auth type and model (0.29: `security.auth.selectedType`, `model.name`), so signing in
 * selects APIMes's first model, unless the user already selected their own. APIMes's selection is
 * recognised by its APIMes base URL and kept while the plan still offers the model.
 */
function withQwenSelection(
  text: string,
  data: Record<string, unknown>,
  baseUrl: string,
  models: readonly ApimesModel[]
): string {
  const current = qwenSelection(data)
  const ours = isApimesQwenUrl(current.baseUrl, baseUrl)
  if (current.authType && !ours) {
    return text
  }
  if (ours && models.some((model) => model.id === current.name)) {
    return text
  }
  const model = models[0]
  if (!model) {
    return text
  }
  const messages = model.protocol === 'messages'
  let next = edited(text, ['security', 'auth', 'selectedType'], messages ? 'anthropic' : 'openai')
  next = edited(next, ['model', 'name'], model.id)
  return edited(next, ['model', 'baseUrl'], messages ? trimBaseUrl(baseUrl) : v1(baseUrl))
}

export async function writeQwenApimesModels(
  baseUrl: string,
  models: readonly ApimesModel[],
  path = qwenSettingsPath()
): Promise<void> {
  const file = (await readJsonObject(path)) ?? { text: '', data: {} }
  const listed = withQwenEntries(file.text, file.data, qwenApimesEntries(baseUrl, models))
  await writeText(path, withQwenSelection(listed, file.data, baseUrl, models))
}

/** Drops each path whose object the removal left empty, innermost first. */
function withoutEmptyObjects(text: string, paths: readonly string[][]): string {
  let next = text
  for (const path of paths) {
    let value: unknown = parse(next)
    for (const key of path) {
      value = isRecord(value) ? value[key] : undefined
    }
    if (isRecord(value) && Object.keys(value).length === 0) {
      next = edited(next, path, undefined)
    }
  }
  return next
}

export async function removeQwenApimesModels(path = qwenSettingsPath()): Promise<void> {
  const file = await readJsonObject(path)
  const providers = file && isRecord(file.data.modelProviders) ? file.data.modelProviders : null
  const listed = (protocol: string) => {
    const list = providers?.[protocol]
    return Array.isArray(list) && list.some(isOwnQwenEntry)
  }
  if (!file || (!listed('openai') && !listed('anthropic'))) {
    return
  }
  let next = withQwenEntries(file.text, file.data, { openai: [], anthropic: [] })
  // APIMes's selection goes with its entries, so Qwen asks for a provider again.
  const entries = [providers?.openai, providers?.anthropic].flatMap((list) =>
    Array.isArray(list) ? list.filter(isOwnQwenEntry) : []
  )
  const selection = qwenSelection(file.data)
  if (entries.some((entry) => isRecord(entry) && entry.baseUrl === selection.baseUrl)) {
    next = edited(next, ['security', 'auth', 'selectedType'], undefined)
    next = edited(next, ['model', 'name'], undefined)
    next = edited(next, ['model', 'baseUrl'], undefined)
    next = withoutEmptyObjects(next, [['security', 'auth'], ['security'], ['model']])
  }
  const left: unknown = parse(next)
  if (
    isRecord(left) &&
    isRecord(left.modelProviders) &&
    Object.keys(left.modelProviders).length === 0
  ) {
    next = edited(next, ['modelProviders'], undefined)
  }
  await writeText(path, next)
}

// --- Command Code: provider.apimes in ~/.commandcode/providers.json. -------------------------------

const COMMAND_CODE_API = {
  messages: 'anthropic-messages',
  responses: 'openai-responses',
  chat: 'openai-completions'
}

export function commandCodeProvidersPath(home = homedir()): string {
  return join(home, '.commandcode', 'providers.json')
}

/** Command Code takes the `/v1` URL for all three APIs and accepts a key only as a reference. */
export function commandCodeApimesProvider(baseUrl: string, models: readonly ApimesModel[]) {
  return {
    name: 'APIMes',
    api: 'openai-completions',
    baseURL: v1(baseUrl),
    apiKey: `{env:${APIMES_KEY_ENV}}`,
    models: Object.fromEntries(
      models.map((model) => [
        model.id,
        { name: model.label, api: COMMAND_CODE_API[model.protocol] }
      ])
    )
  }
}

/** The map key the file already uses (`provider`, or `providers`), else `provider`. */
const providersKey = (data: Record<string, unknown>): string =>
  !('provider' in data) && 'providers' in data ? 'providers' : 'provider'

export async function writeCommandCodeApimesProvider(
  baseUrl: string,
  models: readonly ApimesModel[],
  path = commandCodeProvidersPath()
): Promise<void> {
  const file = (await readJsonObject(path)) ?? { text: '', data: {} }
  const value = commandCodeApimesProvider(baseUrl, models)
  await writeText(path, edited(file.text, [providersKey(file.data), PI_APIMES_PROVIDER], value))
}

export async function removeCommandCodeApimesProvider(
  path = commandCodeProvidersPath()
): Promise<void> {
  const file = await readJsonObject(path)
  const key = file ? providersKey(file.data) : 'provider'
  const providers = file?.data[key]
  if (!file || !isRecord(providers) || !Object.hasOwn(providers, PI_APIMES_PROVIDER)) {
    return
  }
  await writeText(path, edited(file.text, [key, PI_APIMES_PROVIDER], undefined))
}
