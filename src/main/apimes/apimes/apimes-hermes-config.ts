// APIMes fork layer (docs/apimes/FORK.md): APIMes as a named endpoint in Hermes Agent's config.yaml
// (`providers.apimes`, the v12 form of custom_providers; hermes_cli/config_providers.py), in the
// profile Hermes runs (resolveHermesActiveProfileHome). Its `key_env` names APIMES_KEY, which
// signing in puts in Hermes's launch environment, so the key is never written. Every model goes
// over Chat Completions: Hermes's Anthropic transport needs a Python package installs may lack
// (checked on Hermes 0.18.2), and APIMes serves every model there. Its ACP switches to a model as
// `custom:apimes:<id>`. Hermes opens no session without a model, so a config with none starts on
// APIMes's first model (`model.provider: apimes`), removed at sign-out while it still names APIMes.
// Edited through the YAML document, so the user's comments stay.
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { isMap, parseDocument } from 'yaml'
import { APIMES_KEY_ENV, trimBaseUrl } from '../../../shared/apimes/apimes/apimes-agent-routing'
import { PI_APIMES_PROVIDER } from '../../../shared/apimes/apimes/apimes-agent-wiring'
import { resolveHermesActiveProfileHome } from '../../../shared/hermes/hermes-active-profile-home'
import type { ApimesModel } from './apimes-model-catalog'
import { readText, writeText } from './apimes-agent-config-files'

const PATH = ['providers', PI_APIMES_PROVIDER]

const isDirectory = (path: string): Promise<boolean> =>
  stat(path).then(
    (entry) => entry.isDirectory(),
    () => false
  )

/** The root home's config.yaml, as hermes-default-home.ts resolves it but without touching the
 *  disk: HERMES_HOME, else %LOCALAPPDATA%\hermes on Windows and ~/.hermes elsewhere. */
export function hermesConfigPath(
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
  platform: NodeJS.Platform = process.platform
): string {
  const explicit = env.HERMES_HOME?.trim()
  const localAppData = env.LOCALAPPDATA?.trim()
  const root = explicit
    ? explicit
    : platform === 'win32' && localAppData && isAbsolute(localAppData)
      ? join(localAppData, 'hermes')
      : join(home, '.hermes')
  return join(root, 'config.yaml')
}

/** The active profile's config.yaml. A Windows install from before %LOCALAPPDATA% keeps its
 *  dotfolder, which Hermes still honours while the %LOCALAPPDATA% home does not exist. */
async function hermesProfileConfigPath(
  rootConfigPath: string,
  home = homedir(),
  platform: NodeJS.Platform = process.platform
): Promise<string> {
  let root = dirname(rootConfigPath)
  const dotfolder = join(home, '.hermes')
  if (platform === 'win32' && !(await isDirectory(root)) && (await isDirectory(dotfolder))) {
    root = dotfolder
  }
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
