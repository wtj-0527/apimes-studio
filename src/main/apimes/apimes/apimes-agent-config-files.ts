// APIMes fork layer (docs/apimes/FORK.md): routes the agents that read their models from a config file
// of their own to APIMes, by adding an `apimes` entry to the user's file (the rest of the file
// stays as the user wrote it) and removing it at sign-out. The key is never written: every entry
// reads it from APIMES_KEY, which signing in puts in the agent's launch environment. Each
// agent sends every model over its own client protocol; APIMes serves every model in each one.
//   OMP        <~/.omp/agent>/models.yml   `providers.apimes`, Pi's schema (OMP is a Pi fork)
//   Grok       <GROK_HOME or ~/.grok>/config.toml   `[model."apimes-<id>"]` tables, Responses
//   CodeBuddy  ~/.codebuddy/models.json    `models[]` entries `apimes/<id>`, Chat Completions
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseDocument } from 'yaml'
import { APIMES_KEY_ENV, trimBaseUrl } from '../../../shared/apimes/apimes/apimes-agent-routing'
import {
  GROK_APIMES_PREFIX,
  PI_APIMES_PROVIDER
} from '../../../shared/apimes/apimes/apimes-agent-wiring'
import type { ApimesModel } from './apimes-model-catalog'
import { piApimesProvider } from './apimes-pi-models'

type Env = Readonly<Record<string, string | undefined>>

export async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

export async function writeText(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${randomUUID()}.tmp`
  await writeFile(temporary, text, { mode: 0o600 })
  await rename(temporary, path)
}

// --- OMP: models.yml (OMP migrated Pi's models.json to YAML; same provider schema). ---------------

export function ompModelsPath(home = homedir()): string {
  return join(home, '.omp', 'agent', 'models.yml')
}

/** OMP resolves `apiKey` as an environment variable name first (resolveConfigValue). */
export function ompApimesProvider(baseUrl: string, models: readonly ApimesModel[]) {
  return { ...piApimesProvider(baseUrl, models), apiKey: APIMES_KEY_ENV }
}

export async function writeOmpApimesProvider(
  baseUrl: string,
  models: readonly ApimesModel[],
  path = ompModelsPath()
): Promise<void> {
  // A YAML document keeps the user's comments and layout around the entry.
  const document = parseDocument((await readText(path)) ?? '')
  if (document.errors.length > 0) {
    throw new Error(`${path} is not valid YAML; APIMes left it unchanged.`)
  }
  document.setIn(['providers', PI_APIMES_PROVIDER], ompApimesProvider(baseUrl, models))
  await writeText(path, document.toString())
}

export async function removeOmpApimesProvider(path = ompModelsPath()): Promise<void> {
  const text = await readText(path)
  const document = text === null ? null : parseDocument(text)
  if (
    !document ||
    document.errors.length > 0 ||
    !document.hasIn(['providers', PI_APIMES_PROVIDER])
  ) {
    return
  }
  document.deleteIn(['providers', PI_APIMES_PROVIDER])
  await writeText(path, document.toString())
}

// --- Grok: a managed block of [model."apimes-<id>"] tables at the end of config.toml. ------------

/** The block APIMes Studio keeps at the end of a TOML config it shares with the user (Grok, Kimi). */
export const MANAGED_BEGIN = '# >>> APIMes Studio (managed; edits here are replaced) >>>'
export const MANAGED_END = '# <<< APIMes Studio <<<'
const GROK_BEGIN = MANAGED_BEGIN
const GROK_END = MANAGED_END

export function grokConfigPath(env: Env = process.env, home = homedir()): string {
  return join(env.GROK_HOME?.trim() || join(home, '.grok'), 'config.toml')
}

/** TOML basic strings take JSON's escapes for the characters model ids and URLs carry. */
const tomlString = (value: string): string => JSON.stringify(value)

export function grokApimesBlock(baseUrl: string, models: readonly ApimesModel[]): string {
  const base = `${trimBaseUrl(baseUrl)}/v1`
  const tables = models.map((model) =>
    [
      `[model.${tomlString(`${GROK_APIMES_PREFIX}${model.id}`)}]`,
      `model = ${tomlString(model.id)}`,
      `name = ${tomlString(model.label)}`,
      `base_url = ${tomlString(base)}`,
      `env_key = ${tomlString(APIMES_KEY_ENV)}`,
      'api_backend = "responses"'
    ].join('\n')
  )
  return [GROK_BEGIN, ...tables, GROK_END].join('\n\n')
}

/** The file without APIMes's block (and the blank line that set it apart). */
export function withoutManagedBlock(text: string): string {
  const start = text.indexOf(GROK_BEGIN)
  const end = text.indexOf(GROK_END)
  if (start === -1 || end < start) {
    return text
  }
  return `${text.slice(0, start).trimEnd()}${text.slice(end + GROK_END.length).replace(/^\n/, '')}`
}

export async function writeGrokApimesModels(
  baseUrl: string,
  models: readonly ApimesModel[],
  path = grokConfigPath()
): Promise<void> {
  const own = withoutManagedBlock((await readText(path)) ?? '').trimEnd()
  const block = grokApimesBlock(baseUrl, models)
  await writeText(path, `${own ? `${own}\n\n` : ''}${block}\n`)
}

export async function removeGrokApimesModels(path = grokConfigPath()): Promise<void> {
  const text = await readText(path)
  if (text === null || !text.includes(GROK_BEGIN)) {
    return
  }
  const own = withoutManagedBlock(text).trimEnd()
  await writeText(path, own ? `${own}\n` : '')
}

// --- CodeBuddy: entries in ~/.codebuddy/models.json. ---------------------------------------------

const CODEBUDDY_VENDOR = 'APIMes'

export function codebuddyModelsPath(home = homedir()): string {
  return join(home, '.codebuddy', 'models.json')
}

type CodebuddyFile = { models?: unknown; availableModels?: unknown } & Record<string, unknown>

async function readCodebuddyFile(path: string): Promise<CodebuddyFile | null> {
  const text = await readText(path)
  if (text === null) {
    return null
  }
  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${path} is not a JSON object; APIMes left it unchanged.`)
  }
  return { ...parsed }
}

const isApimesEntry = (entry: unknown): boolean =>
  typeof entry === 'object' &&
  entry !== null &&
  'vendor' in entry &&
  entry.vendor === CODEBUDDY_VENDOR
const isApimesId = (id: unknown): boolean =>
  typeof id === 'string' && id.startsWith(`${PI_APIMES_PROVIDER}/`)

/** CodeBuddy speaks Chat Completions; `url` is the full endpoint path, `${VAR}` reads the key. */
export function codebuddyApimesModels(baseUrl: string, models: readonly ApimesModel[]) {
  const url = `${trimBaseUrl(baseUrl)}/v1/chat/completions`
  return models.map((model) => ({
    id: `${PI_APIMES_PROVIDER}/${model.id}`,
    name: model.label,
    vendor: CODEBUDDY_VENDOR,
    apiKey: `\${${APIMES_KEY_ENV}}`,
    url,
    supportsToolCall: true,
    supportsImages: true,
    supportsReasoning: true
  }))
}

function withCodebuddyModels(
  file: CodebuddyFile,
  entries: readonly { id: string }[]
): CodebuddyFile {
  const own = Array.isArray(file.models) ? file.models.filter((entry) => !isApimesEntry(entry)) : []
  const next: CodebuddyFile = { ...file, models: [...own, ...entries] }
  // A user who limits the dropdown keeps the limit; APIMes's models join it.
  if (Array.isArray(file.availableModels)) {
    next.availableModels = [
      ...file.availableModels.filter((id) => !isApimesId(id)),
      ...entries.map((entry) => entry.id)
    ]
  }
  return next
}

export async function writeCodebuddyApimesModels(
  baseUrl: string,
  models: readonly ApimesModel[],
  path = codebuddyModelsPath()
): Promise<void> {
  const file = (await readCodebuddyFile(path)) ?? {}
  const next = withCodebuddyModels(file, codebuddyApimesModels(baseUrl, models))
  await writeText(path, `${JSON.stringify(next, null, 2)}\n`)
}

export async function removeCodebuddyApimesModels(path = codebuddyModelsPath()): Promise<void> {
  const file = await readCodebuddyFile(path)
  if (!file || !Array.isArray(file.models) || !file.models.some(isApimesEntry)) {
    return
  }
  const next = withCodebuddyModels(file, [])
  if (
    Array.isArray(next.models) &&
    next.models.length === 0 &&
    !Array.isArray(file.availableModels)
  ) {
    delete next.models
  }
  await writeText(path, `${JSON.stringify(next, null, 2)}\n`)
}
