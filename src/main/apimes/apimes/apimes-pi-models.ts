// APIMes fork layer (docs/apimes/FORK.md): routes Pi to APIMes. Pi reads custom providers from
// <agent-dir>/models.json (PI_CODING_AGENT_DIR, default ~/.pi/agent) and picks the API per model,
// so the `apimes` provider sends Claude models over Anthropic Messages, GPT models over OpenAI
// Responses and the rest over Chat Completions: APIMes converts nothing. The key is not written
// to disk: the provider reads it from APIMES_KEY, which signing in puts in Pi's launch
// environment. Every other provider in the file stays as the user wrote it.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { APIMES_KEY_ENV, trimBaseUrl } from '../../../shared/apimes/apimes/apimes-agent-routing'
import {
  PI_APIMES_PROVIDER,
  type ApimesProtocol
} from '../../../shared/apimes/apimes/apimes-agent-wiring'
import type { ApimesModel } from './apimes-model-catalog'

const PI_API: Record<ApimesProtocol, string> = {
  messages: 'anthropic-messages',
  responses: 'openai-responses',
  chat: 'openai-completions'
}

export function piModelsPath(
  env: Readonly<Record<string, string | undefined>> = process.env
): string {
  const agentDir = env.PI_CODING_AGENT_DIR?.trim() || join(homedir(), '.pi', 'agent')
  return join(agentDir, 'models.json')
}

/** Pi's provider entry for APIMes. Anthropic's SDK appends /v1/messages to the root; OpenAI's
 *  clients append /responses or /chat/completions to the /v1 base. */
export function piApimesProvider(baseUrl: string, models: readonly ApimesModel[]) {
  const root = trimBaseUrl(baseUrl)
  return {
    name: 'APIMes',
    baseUrl: `${root}/v1`,
    apiKey: `$${APIMES_KEY_ENV}`,
    api: PI_API.chat,
    models: models.map((model) => ({
      id: model.id,
      name: model.label,
      api: PI_API[model.protocol],
      ...(model.protocol === 'messages' ? { baseUrl: root } : {})
    }))
  }
}

type PiModelsFile = { providers?: Record<string, unknown> } & Record<string, unknown>

async function readModelsFile(path: string): Promise<PiModelsFile | null> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return null
  }
  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${path} is not a JSON object; APIMes left it unchanged.`)
  }
  return { ...parsed }
}

async function writeModelsFile(path: string, file: PiModelsFile): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${randomUUID()}.tmp`
  await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
  await rename(temporary, path)
}

/** Adds or refreshes the APIMes provider; a file Pi could not read either is left alone. */
export async function writePiApimesProvider(
  baseUrl: string,
  models: readonly ApimesModel[],
  path = piModelsPath()
): Promise<void> {
  const file = (await readModelsFile(path)) ?? {}
  const providers = { ...file.providers, [PI_APIMES_PROVIDER]: piApimesProvider(baseUrl, models) }
  await writeModelsFile(path, { ...file, providers })
}

/** Removes the APIMes provider on sign-out; the rest of the file stays. */
export async function removePiApimesProvider(path = piModelsPath()): Promise<void> {
  const file = await readModelsFile(path)
  if (!file?.providers || !Object.hasOwn(file.providers, PI_APIMES_PROVIDER)) {
    return
  }
  const { [PI_APIMES_PROVIDER]: _removed, ...providers } = file.providers
  await writeModelsFile(path, { ...file, providers })
}
