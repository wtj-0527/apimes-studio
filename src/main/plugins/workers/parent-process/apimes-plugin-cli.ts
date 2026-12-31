// apimes-rename: keep plugin CLI protocol
import { legacyMachine } from '#shared/branding/apimes-legacy-machine'
import {
  access,
  constants,
  link,
  lstat,
  mkdir,
  readFile,
  writeFile,
  rename,
  rm
} from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { delimiter, isAbsolute, join } from 'node:path'
import {
  fitWindowsPathSegments,
  WINDOWS_SAFE_PATH_MAX_CHARS
} from '../../../../shared/shell/launch/windows-path-budget'
import type { PluginWorkerLogSink } from './plugin-host-process-types'
import { isBunAotExecutable } from '../../../../shared/runtime/bun-compiled-executable'
import { isApimesForkActive } from '../../../../shared/branding/apimes-fork-mode'
import {
  resolveDesktopAppResourcesPath,
  resolveDesktopBunAotRuntimePath
} from '../../../../shared/runtime/desktop-bun-aot-runtime'
import { quotePosixShell } from '../../../../shared/shell/launch/shell-argument-quoting'
import { getBundledLauncherPath } from '../../../cli/packaged-assets/bundled-cli-launcher-path'
import {
  type AppEnvironment,
  getAppEnvironment,
  hasAppEnvironment
} from '../../../../shared/app-lifecycle/app-environment'
import {
  boundedAgentPreparation,
  pendingAgentDiscovery,
  pluginAgentCliWanted
} from '../../hooks/plugin-hook-dispatch'

const readyDirectories = new Map<string, string>()
const directories = new Map<string, Promise<string>>()

async function publish(path: string, data: string | Uint8Array): Promise<void> {
  const temp = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, data, { mode: 0o700, flag: 'wx' })
    await rename(temp, path)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}

function pluginCliNames(platform: NodeJS.Platform): string[] {
  if (platform === 'win32') {
    return ['orca.exe']
  }
  return platform === 'linux' ? ['orca', 'orca-ide'] : ['orca']
}

async function install(profile: string, launcher: string, devRoot?: string): Promise<string> {
  await access(launcher, constants.X_OK)
  const windows = process.platform === 'win32'
  const dir = join(profile, process.platform === 'linux' ? 'linux-orca-cli-shim' : 'plugin-cli')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  if (!(await lstat(dir)).isDirectory() || dir.includes(delimiter)) {
    throw new Error('Unsafe plugin CLI directory')
  }
  for (const name of pluginCliNames(process.platform)) {
    const target = join(dir, name)
    if (windows) {
      const binary = devRoot
        ? join(devRoot, 'native', 'windows-cli-launcher', '.build', 'orca.exe')
        : launcher
      const entry = devRoot ? `plugin-entry=${join(devRoot, 'out', 'cli', 'index.js')}\n` : ''
      await publish(target, await readFile(binary))
      await publish(
        join(dir, 'apimes-launcher.cfg'),
        `${entry}plugin-cli=${launcher}\nuser-data=${profile}\n`
      )
    } else {
      await publish(
        target,
        `#!/bin/sh\nunset APIMES_STUDIO_CLI_COMMAND\nexport APIMES_STUDIO_USER_DATA_PATH=${quotePosixShell(profile)}\nexec ${quotePosixShell(launcher)} --apimes-plugin-cli "$@"\n`
      )
    }
  }
  return dir
}

type CliHost = Pick<AppEnvironment, 'isPackaged' | 'getAppPath' | 'getCliLauncherPath'>

export async function addPluginCli(
  env: Record<string, string>,
  app: CliHost,
  log: PluginWorkerLogSink
): Promise<void> {
  const prepared = { ...env }
  try {
    await prepare(prepared, app)
    Object.assign(env, prepared)
  } catch (error) {
    log(
      'warn',
      `Plugin CLI compatibility unavailable: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

async function prepare(env: Record<string, string>, app: CliHost): Promise<void> {
  const profile = env.APIMES_STUDIO_USER_DATA_PATH
  const resources = process.resourcesPath ?? resolveDesktopAppResourcesPath()
  const devRoot = process.platform === 'win32' && !app.isPackaged() ? app.getAppPath() : undefined
  const launcher =
    app.getCliLauncherPath?.() ??
    (app.isPackaged()
      ? resources && getBundledLauncherPath(process.platform, resources)
      : devRoot
        ? process.execPath
        : join(profile, 'cli', 'bin', 'apimes'))
  if (!launcher || !isAbsolute(launcher)) {
    throw new Error('No application CLI available for this worker')
  }
  let pending = directories.get(profile)
  if (!pending) {
    pending = install(profile, launcher, devRoot).catch((error) => {
      directories.delete(profile)
      throw error
    })
    directories.set(profile, pending)
  }
  const dir = await pending
  readyDirectories.set(profile, dir)
  if (!devRoot) {
    env.APIMES_STUDIO_PLUGIN_CLI_TARGET = launcher
  }
  env.ORCA_USER_DATA_PATH = profile
  env.ORCA_BIN = join(dir, pluginCliNames(process.platform)[0])
  env.ORCA_CLI_BIN_DIR = dir
  env.ORCA_CLI_COMMAND = env.ORCA_BIN
  if (resources) {
    env.ORCA_APP_RESOURCES_PATH = resources
  }
  const inherited =
    process.platform === 'win32'
      ? fitWindowsPathSegments((env.PATH ?? '').split(';').filter(Boolean), {
          env,
          maxChars: Math.max(0, WINDOWS_SAFE_PATH_MAX_CHARS - dir.length - 1)
        }).join(';')
      : env.PATH
  env.PATH = [dir, inherited].filter(Boolean).join(delimiter)
}

const runtimeAliases = new Map<string, string>()
const preparing = new Map<string, Promise<void>>()

async function installRuntime(dir: string, runtime: string): Promise<string> {
  if (process.platform !== 'win32') {
    const target = join(dir, 'plugin-runtime')
    await publish(
      target,
      `#!/bin/sh\nunset ELECTRON_RUN_AS_NODE\nexec ${quotePosixShell(runtime)} --apimes-studio-internal-child run-script "$@"\n`
    )
    return target
  }
  return installWindowsPluginRuntime(dir, runtime)
}

export async function installWindowsPluginRuntime(dir: string, runtime: string): Promise<string> {
  // Ensemble dispatches run-script by basename. Keep the alias in the private plugin directory only.
  const target = join(dir, `${legacyMachine.runtime}.exe`)
  const temp = `${target}.${randomUUID()}.tmp`
  try {
    await link(runtime, temp)
    await rename(temp, target)
  } finally {
    await rm(temp, { force: true })
  }
  return target
}

function prepareAgentCli(): Promise<void> | undefined {
  if (!pluginAgentCliWanted() || !hasAppEnvironment() || !isApimesForkActive()) {
    return
  }
  const app = getAppEnvironment()
  const profile = app.getPath('userData')
  const runtime = isBunAotExecutable() ? process.execPath : resolveDesktopBunAotRuntimePath()
  if (readyDirectories.has(profile) && (!runtime || runtimeAliases.has(profile))) {
    return
  }
  let pending = preparing.get(profile)
  if (!pending) {
    pending = (async () => {
      if (!readyDirectories.has(profile)) {
        await prepare({ APIMES_STUDIO_USER_DATA_PATH: profile }, app)
      }
      const dir = readyDirectories.get(profile)
      if (dir && runtime && pluginAgentCliWanted()) {
        runtimeAliases.set(profile, await installRuntime(dir, runtime))
      }
    })().finally(() => preparing.delete(profile))
    preparing.set(profile, pending)
  }
  return pending
}

export function prepareAgentPluginCli(): Promise<void> | undefined {
  const discovery = pendingAgentDiscovery()
  const work = discovery ? discovery.then(prepareAgentCli) : prepareAgentCli()
  return work && boundedAgentPreparation(work)
}

const terminalKey = 'ORCA_TERMINAL_HANDLE'
const chatKey = 'ORCA_AGENT_SESSION_ID'
const workspaceKey = 'ORCA_WORKSPACE_ID'
const worktreeKey = 'ORCA_WORKTREE_ID'
const providerKey = 'ORCA_SHARED_TOOL_PROCESS_PROVIDER'

const callerKeys = [terminalKey, chatKey, workspaceKey, worktreeKey]

export function pluginCallerKeys(env: Readonly<Record<string, string>>): string[] {
  const dir = env.ORCA_CLI_BIN_DIR
  if (
    !dir ||
    !hasAppEnvironment() ||
    readyDirectories.get(getAppEnvironment().getPath('userData')) !== dir
  ) {
    return []
  }
  return callerKeys.filter((key) => key in env)
}

export function agentPluginCliEnv(
  env: Readonly<Record<string, string>>,
  caller: { sessionId: string } | { terminal: string } | { shared: true }
): Record<string, string> {
  if (readyDirectories.size === 0 || !pluginAgentCliWanted() || !hasAppEnvironment()) {
    return {}
  }
  const profile = getAppEnvironment().getPath('userData')
  const dir = readyDirectories.get(profile)
  if (!dir) {
    return {}
  }
  const runtime = runtimeAliases.get(profile)
  const cli = {
    ...(runtime ? { AGENT_TEAM_NODE: runtime } : {}),
    ORCA_CLI_BIN_DIR: dir,
    ORCA_CLI_COMMAND: join(dir, pluginCliNames(process.platform)[0])
  }
  // Shared tools resolve the caller through CLI status. Only the native CLI receives credentials.
  if ('shared' in caller) {
    return { ...cli, [providerKey]: 'shared' }
  }
  if ('sessionId' in caller) {
    return { ...cli, [chatKey]: caller.sessionId }
  }
  const workspace = env.APIMES_STUDIO_WORKSPACE_ID ?? env.APIMES_STUDIO_WORKTREE_ID
  return {
    ...cli,
    [terminalKey]: caller.terminal,
    ...(workspace ? { [workspaceKey]: workspace } : {}),
    ...(env.APIMES_STUDIO_WORKTREE_ID ? { [worktreeKey]: env.APIMES_STUDIO_WORKTREE_ID } : {})
  }
}
