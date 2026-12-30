import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, realpath, rmdir, unlink } from 'node:fs/promises'
import { dirname, join, win32 } from 'node:path'
import { runProcess } from '@orca/process-host'
import { parse as parseToml } from 'smol-toml'
import { parseCodexCliVersion } from '#shared/agent-launch/startup/codex-cli-installation'
import { getAppEnvironment } from '#shared/app-lifecycle/app-environment'
import { compareAppVersions } from '#shared/app-lifecycle/identity/app-version'
import { isDefinitiveAbsence } from '#shared/errors/definitive-filesystem-absence'
import { errnoCodeOrUnknown } from '#shared/errors/errno-code'
import { agentExecutableStamp } from '../../native-chat/agent-model-catalog/agent-model-catalog-input-stamp'
import { resolveProviderChildEnv } from '../../provider-process/provider-process-launch'
import { getSystemCodexHomePath } from '../configuration/homes/codex-home-paths'
import { stripCodexSharedSqliteHome } from '../configuration/toml/config-toml-shared-sqlite-home'
import { parseTomlKeyPath } from '../configuration/toml/config-toml-key-path'
import { classifyStaticCodexExecutable } from '../structured/launch/codex-cli-static-executable'
import { readCodexHomeFile } from '../structured/launch/codex-configured-launch-defaults'
import type { CodexAppServerLaunch } from './codex-app-server-launch'
import { codexLaunchConfigValues } from './codex-launch-config-values'

/** Older builds keep the log database in sqlite_home, beside the history every chat must share. */
const LOG_DIR_SETTING_SINCE = '0.164.0'
const LOG_DIR_FLAG_SINCE = '0.179.0'
const LOG_LOCATION_KEYS = ['log_dir', 'sqlite_home']

const LOG_DIR_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
/** All Codex writes there; -journal replaces -wal and -shm on a network drive. */
const LOG_FILES = ['', '-wal', '-shm', '-journal'].map((suffix) => `logs_2.sqlite${suffix}`)
const LEFTOVER_AFTER_MS = 7 * 24 * 60 * 60 * 1000

const logRoot = (): string => join(getAppEnvironment().getPath('userData'), 'codex-logs')

/**
 * Codex gives up on a log write after waiting 5s for its database, and warns in every open chat.
 * Servers sharing one database therefore fail together whenever one of them stalls mid-write, so
 * each start gets a new log folder. Null leaves the launch alone.
 */
export async function ownCodexLogDir(
  launch: CodexAppServerLaunch,
  codexVersion: string | null | undefined
): Promise<{ args: string[]; logDir: string } | null> {
  const version = parseCodexCliVersion(codexVersion)
  if (
    version === null ||
    compareAppVersions(version, LOG_DIR_SETTING_SINCE) < 0 ||
    launch.args.at(-1) !== 'app-server'
  ) {
    return null
  }
  try {
    if (!(await isStockCodex(launch)) || (await userChoseLogLocation(launch))) {
      return null
    }
    const logDir = await createLogDir(logRoot())
    const args =
      compareAppVersions(version, LOG_DIR_FLAG_SINCE) >= 0
        ? [...launch.args, '--log-dir', logDir]
        : [...launch.args.slice(0, -1), '-c', `log_dir=${JSON.stringify(logDir)}`, 'app-server']
    return { args, logDir }
  } catch (error) {
    console.warn('[codex-app-server] keeping the shared log database', error)
    return null
  }
}

/** A wrapper or version-manager shim can report Codex's version yet refuse its arguments. */
async function isStockCodex(launch: CodexAppServerLaunch): Promise<boolean> {
  const { command } = launch
  const env = resolveProviderChildEnv(launch, process.env)
  const stamp = await agentExecutableStamp({ command, cwd: launch.cwd ?? process.cwd(), env })
  return (await classifyStaticCodexExecutable({ command, prefixArgs: [], stamp })) === 'static'
}

async function createLogDir(root: string): Promise<string> {
  await mkdir(root, { recursive: true, mode: 0o700 })
  await assertOwnDirectory(root)
  while (true) {
    const logDir = join(root, randomUUID())
    try {
      await mkdir(logDir, { mode: 0o700 })
      return logDir
    } catch (error) {
      if (errnoCodeOrUnknown(error) !== 'EEXIST') {
        throw error
      }
    }
  }
}

/** Refuses a link or junction, or a folder other users can write to. */
async function assertOwnDirectory(path: string): Promise<void> {
  const stats = await lstat(path)
  const uid = process.getuid?.()
  if (
    !stats.isDirectory() ||
    (uid !== undefined && (stats.uid !== uid || (stats.mode & 0o022) !== 0))
  ) {
    throw new Error('The Codex log folder is a link or is not private to this user')
  }
}

/** Removes a finished server's folder, or keeps all of it when anything else is inside. */
export async function removeCodexLogDir(logDir: string): Promise<void> {
  try {
    await assertOwnDirectory(dirname(logDir))
    await assertOwnDirectory(logDir)
    const names = await readdir(logDir)
    if (names.every((name) => LOG_FILES.includes(name))) {
      // In this order Windows, which refuses to delete an open file, keeps a live database whole.
      for (const name of LOG_FILES.filter((file) => names.includes(file))) {
        await unlink(join(logDir, name))
      }
      await rmdir(logDir)
    }
  } catch (error) {
    if (!isDefinitiveAbsence(error)) {
      console.warn('[codex-app-server] kept a finished log folder', error)
    }
  }
}

/** Removes folders a crash left, unless something was written there lately or still uses them. */
export async function sweepCodexLogDirs(): Promise<void> {
  const root = logRoot()
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const leftovers: string[] = []
  for (const entry of entries) {
    if (entry.isDirectory() && LOG_DIR_NAME.test(entry.name)) {
      const logDir = join(root, entry.name)
      const stats = await Promise.all(
        [logDir, ...LOG_FILES.map((name) => join(logDir, name))].map((path) =>
          lstat(path).catch(() => null)
        )
      )
      const writtenAt = Math.max(...stats.map((each) => each?.mtimeMs ?? 0))
      if (Date.now() - writtenAt > LEFTOVER_AFTER_MS) {
        leftovers.push(entry.name)
      }
    }
  }
  if (leftovers.length === 0) {
    return
  }
  const commandLines = await runningCommandLines()
  for (const name of leftovers) {
    if (commandLines !== null && !commandLines.includes(name)) {
      await removeCodexLogDir(join(root, name))
    }
  }
}

/** Every server names its folder in its arguments. Null when they can't be read. */
async function runningCommandLines(): Promise<string | null> {
  if (process.platform === 'win32') {
    // Windows itself refuses to delete a database a server has open.
    return ''
  }
  const result = await runProcess({
    program: 'ps',
    args: ['-A', '-ww', '-o', 'args='],
    timeoutMs: 10_000,
    maxOutputBytes: 32 * 1024 * 1024
  }).catch(() => null)
  return result && !result.timedOut && !result.outputTruncated && result.code === 0
    ? result.stdout
    : null
}

async function userChoseLogLocation(launch: CodexAppServerLaunch): Promise<boolean> {
  const named = codexLaunchConfigValues(launch.args).some((value) =>
    LOG_LOCATION_KEYS.includes(parseTomlKeyPath(value)?.segments[0] ?? '')
  )
  const env = resolveProviderChildEnv(launch, process.env)
  if (named || env.CODEX_SQLITE_HOME?.trim()) {
    return true
  }
  const folders = [
    env.CODEX_HOME || getSystemCodexHomePath(),
    process.platform === 'win32'
      ? win32.join(env.ProgramData ?? 'C:\\ProgramData', 'OpenAI', 'Codex')
      : '/etc/codex',
    ...(await projectConfigFolders(launch.cwd ?? process.cwd()))
  ]
  const configs = await Promise.all(
    folders.map((folder) => readCodexHomeFile(folder, 'config.toml'))
  )
  return configs.some((config) => {
    const settings = parseToml(stripCodexSharedSqliteHome(config.replace(/^\uFEFF/, '')))
    return LOG_LOCATION_KEYS.some((key) => settings[key] !== undefined)
  })
}

/** Every folder Codex could read as project config; which of them it trusts is its own decision. */
async function projectConfigFolders(cwd: string): Promise<string[]> {
  const folders: string[] = []
  let folder = await realpath(cwd)
  while (true) {
    folders.push(join(folder, '.codex'))
    const parent = dirname(folder)
    if (parent === folder) {
      return folders
    }
    folder = parent
  }
}
