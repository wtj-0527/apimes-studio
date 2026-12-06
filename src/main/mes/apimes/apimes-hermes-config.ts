// Mes fork layer (docs/mes/FORK.md): APIMes as a named endpoint in Hermes Agent's config.yaml
// (`providers.apimes`, the v12 form of custom_providers; hermes_cli/config_providers.py), in the
// profile Hermes runs (resolveHermesActiveProfileHome). Its `key_env` names MES_APIMES_KEY, which
// signing in puts in Hermes's launch environment, so the key is never written. Every model goes
// over Chat Completions: Hermes's Anthropic transport needs a Python package installs may lack
// (checked on Hermes 0.18.2), and APIMes serves every model there. Its ACP switches to a model as
// `custom:apimes:<id>`. Hermes opens no session without a model, so a config with none starts on
// APIMes's first model (`model.provider: apimes`), removed at sign-out while it still names APIMes.
// Edited through the YAML document, so the user's comments stay.
import { join } from 'node:path'
import { isMap, parseDocument } from 'yaml'
import { APIMES_KEY_ENV, trimBaseUrl } from '../../../shared/mes/apimes/apimes-agent-routing'
import { PI_APIMES_PROVIDER } from '../../../shared/mes/apimes/apimes-agent-wiring'
import { resolveHermesActiveProfileHome } from '../../../shared/hermes/hermes-active-profile-home'
import { getHermesHome } from '../../hermes/hermes-default-home'
import type { ApimesModel } from './apimes-model-catalog'
import { readText, writeText } from './apimes-agent-config-files'

const PATH = ['providers', PI_APIMES_PROVIDER]

/** The root home's config.yaml; writes go to the active profile's (hermesProfileConfigPath). */
export function hermesConfigPath(env: NodeJS.ProcessEnv = process.env, home?: string): string {
  return join(getHermesHome(env, home), 'config.yaml')
}

async function hermesProfileConfigPath(rootConfigPath: string): Promise<string> {
  const root = rootConfigPath.slice(0, -'config.yaml'.length - 1)
  return join(await resolveHermesActiveProfileHome(root), 'config.yaml')
}

export function hermesApimesProvider(baseUrl: string, models: readonly ApimesModel[]) {
  return {
    name: 'APIMes',
    api: `${trimBaseUrl(baseUrl)}/v1`,
    key_env: APIMES_KEY_ENV,
    transport: 'chat_completions',
    models: Object.fromEntries(models.map((model) => [model.id, {}]))
  }
}

function documentOf(text: string, path: string) {
  const document = parseDocument(text)
  if (document.errors.length > 0 || (document.contents !== null && !isMap(document.contents))) {
    throw new Error(`${path} is not a YAML mapping; APIMes left it unchanged.`)
  }
  return document
}

export async function writeHermesApimesModels(
  baseUrl: string,
  models: readonly ApimesModel[],
  rootConfigPath = hermesConfigPath()
): Promise<void> {
  const path = await hermesProfileConfigPath(rootConfigPath)
  const document = documentOf((await readText(path)) ?? '', path)
  document.setIn(PATH, document.createNode(hermesApimesProvider(baseUrl, models)))
  const first = models[0]?.id
  if (first && !document.has('model')) {
    document.set('model', document.createNode({ provider: PI_APIMES_PROVIDER, default: first }))
  }
  await writeText(path, String(document))
}

export async function removeHermesApimesModels(rootConfigPath = hermesConfigPath()): Promise<void> {
  const path = await hermesProfileConfigPath(rootConfigPath)
  const text = await readText(path)
  if (text === null) {
    return
  }
  const document = documentOf(text, path)
  const startsOnApimes = document.getIn(['model', 'provider']) === PI_APIMES_PROVIDER
  if (!document.hasIn(PATH) && !startsOnApimes) {
    return
  }
  document.deleteIn(PATH)
  if (startsOnApimes) {
    document.delete('model')
  }
  const providers = document.getIn(['providers'])
  if (isMap(providers) && providers.items.length === 0) {
    document.delete('providers')
  }
  await writeText(path, String(document))
}
