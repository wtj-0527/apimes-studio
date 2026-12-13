// APIMes fork layer (docs/apimes/FORK.md): APIMes in DeepSeek Harness (DSH 0.2) chats. DSH takes pi-ai
// provider routes in its `llm-pi-ai` entry (`apiKeyEnv` reads the key from the environment), one
// API per route, so APIMes is three routes (APIMES_PROTOCOL_PROVIDERS). A `--patch` overlay replaces
// the entry's whole `providers` map (cordis-plugin-include patch.ts), so the overlay carries the
// user's own routes too: each refresh reads them from `dsh --profile acp --dump-config` (the
// composed profile, run without the overlay) and writes <DSH_HOME>/apimes.patch.yml. The user's
// DSH files are never edited. The chat launch adds `--patch` once the file is written
// (apimes-dsh-patch-args.ts); sign-out drops the argument, then the file.
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { isMap, isScalar, isSeq, parseDocument, Document, YAMLMap } from 'yaml'
import { runProcess } from '@orca/process-host'
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import { DSH_LAUNCH_SPEC } from '../../dsh/dsh-acp-launch-spec'
import { resolveAcpLaunchCommandAsync } from '../../acp/launch/acp-launch-command'
import { hostShellEnvironment } from '../../runtime/agent-session/environment/structured-agent-shell-environment'
import { APIMES_KEY_ENV, trimBaseUrl } from '../../../shared/apimes/apimes/apimes-agent-routing'
import {
  APIMES_PROTOCOL_PROVIDERS,
  type ApimesProtocol
} from '../../../shared/apimes/apimes/apimes-agent-wiring'
import type { ApimesModel } from './apimes-model-catalog'
import { writeText } from './apimes-agent-config-files'
import { setApimesDshOverlayPath } from './apimes-dsh-patch-args'
import { refreshDshOwnKey } from './apimes-dsh-own-key'

type Env = Readonly<Record<string, string | undefined>>

const ENTRY = 'llm-pi-ai'
const API: Readonly<Record<ApimesProtocol, string>> = {
  messages: 'anthropic-messages',
  responses: 'openai-responses',
  chat: 'openai-completions'
}
const LABEL: Readonly<Record<ApimesProtocol, string>> = {
  messages: 'APIMes (Messages)',
  responses: 'APIMes (Responses)',
  chat: 'APIMes'
}
/** DSH offers a model reasoning levels only when its entry declares them (key: level, value: wire
 *  spelling; `off` sends nothing). Chat Completions models declare none, as DSH's hand-declared
 *  models do. */
const EFFORTS: Readonly<Partial<Record<ApimesProtocol, Record<string, string | null>>>> = {
  messages: { off: null, low: 'low', medium: 'medium', high: 'high', max: 'max' },
  responses: { off: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh' }
}

export function dshOverlayPath(env: Env = process.env, home = homedir()): string {
  return join(env.DSH_HOME?.trim() || join(home, '.dsh'), 'apimes.patch.yml')
}

/** The enabled `llm-pi-ai` entry anywhere in a composed tree (groups nest entries). */
function findEntry(node: unknown): YAMLMap | null {
  if (isSeq(node)) {
    for (const item of node.items) {
      const found = findEntry(item)
      if (found) {
        return found
      }
    }
    return null
  }
  if (!isMap(node)) {
    return null
  }
  if (node.get('id') === ENTRY) {
    return node.get('disabled') === true ? null : node
  }
  for (const pair of node.items) {
    const found = findEntry(pair.value)
    if (found) {
      return found
    }
  }
  return null
}

function apimesRoute(protocol: ApimesProtocol, baseUrl: string, models: readonly ApimesModel[]) {
  const efforts = EFFORTS[protocol]
  return {
    displayName: LABEL[protocol],
    apiKeyEnv: APIMES_KEY_ENV,
    api: API[protocol],
    // The Anthropic SDK appends /v1/messages itself.
    baseURL: protocol === 'messages' ? trimBaseUrl(baseUrl) : `${trimBaseUrl(baseUrl)}/v1`,
    models: models.map((model) => ({
      id: model.id,
      name: model.label,
      ...(efforts ? { reasoningEfforts: efforts } : {})
    }))
  }
}

/** The overlay for a composed profile, or null when it has no enabled `llm-pi-ai` entry (an
 *  overlay would then add nothing). The user's routes are copied node for node, so their tags
 *  survive; an `apimes*` route of their own is replaced. */
export function dshApimesOverlay(
  composedYaml: string,
  baseUrl: string,
  models: readonly ApimesModel[]
): string | null {
  const composed = parseDocument(composedYaml, { logLevel: 'error' })
  const entry = findEntry(composed.contents)
  if (!entry || models.length === 0) {
    return null
  }
  const overlay = new Document()
  const providers = new YAMLMap(overlay.schema)
  overlay.contents = overlay.createNode([{ id: ENTRY, config: { providers } }])
  const own = entry.getIn(['config', 'providers'], true)
  const ours = new Set<string>(Object.values(APIMES_PROTOCOL_PROVIDERS))
  if (isMap(own)) {
    for (const pair of own.items) {
      if (isScalar(pair.key) && !ours.has(String(pair.key.value))) {
        providers.items.push(pair.clone(overlay.schema))
      }
    }
  }
  for (const protocol of ['chat', 'responses', 'messages'] as const) {
    const routed = models.filter((model) => model.protocol === protocol)
    if (routed.length > 0) {
      providers.set(
        APIMES_PROTOCOL_PROVIDERS[protocol],
        overlay.createNode(apimesRoute(protocol, baseUrl, routed))
      )
    }
  }
  return String(overlay)
}

type DumpConfig = (env: Env) => Promise<string | null>

/** `dsh --profile acp --dump-config` (DSH 0.2 composes the profile and prints it without booting)
 *  from the program and environment a DSH chat launches with; null when DSH is not installed. */
export const dumpDshConfig: DumpConfig = async (launchEnv) => {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries({ ...(await hostShellEnvironment()), ...launchEnv })) {
    if (value !== undefined) {
      env[name] = value
    }
  }
  const { command, prefixArgs } = await resolveAcpLaunchCommandAsync(DSH_LAUNCH_SPEC, env, {
    dataDirectory: null
  })
  if (!isAbsolute(command)) {
    return null
  }
  const result = await runProcess({
    program: command,
    args: [...prefixArgs, '--profile', 'acp', '--dump-config'],
    env,
    timeoutMs: 15_000,
    maxOutputBytes: 8 * 1024 * 1024
  }).catch(() => null)
  return result?.code === 0 ? result.stdout : null
}

/** Writes the overlay for the signed-in key's models and turns the launch argument on; leaves DSH
 *  on its own routes when it is not installed or its profile has no pi-ai entry. `launchEnv` is
 *  DSH's launch environment (Settings > Agents > Environment), which may move DSH_HOME. */
export async function refreshDshOverlay(
  baseUrl: string,
  models: readonly ApimesModel[],
  launchEnv: Env,
  dump: DumpConfig = dumpDshConfig
): Promise<void> {
  const composed = await dump(launchEnv)
  const overlay = composed === null ? null : dshApimesOverlay(composed, baseUrl, models)
  const path = dshOverlayPath({ ...process.env, ...launchEnv })
  if (overlay === null) {
    setApimesDshOverlayPath(null)
    await rm(path, { force: true })
    return
  }
  await writeText(path, overlay)
  setApimesDshOverlayPath(path)
}

/** Drops the launch argument, then the file. */
export async function removeDshOverlay(launchEnv: Env): Promise<void> {
  setApimesDshOverlayPath(null)
  await rm(dshOverlayPath({ ...process.env, ...launchEnv }), { force: true })
}

type LaunchSettings = Parameters<typeof resolveTuiAgentLaunchEnv>[1]

/** Sign-in and the usage poll: never blocks the other agents' routing. */
export async function routeDsh(
  baseUrl: string,
  models: readonly ApimesModel[],
  settings: LaunchSettings
): Promise<void> {
  await refreshDshOwnKey()
  await refreshDshOverlay(baseUrl, models, resolveTuiAgentLaunchEnv('dsh', settings)).catch(
    (error: unknown) => console.warn('[apimes] DSH was not routed:', error)
  )
}

export async function unrouteDsh(settings: LaunchSettings): Promise<void> {
  await removeDshOverlay(resolveTuiAgentLaunchEnv('dsh', settings)).catch(() => undefined)
}
