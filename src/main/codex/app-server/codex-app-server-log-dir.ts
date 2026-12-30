import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, join, win32 } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import { parseCodexCliVersion } from '#shared/agent-launch/startup/codex-cli-installation'
import { getAppEnvironment } from '#shared/app-lifecycle/app-environment'
import { compareAppVersions } from '#shared/app-lifecycle/identity/app-version'
import { codexCliOutput } from '../../codex-cli/codex-app-server-version'
import { resolveProviderChildEnv } from '../../provider-process/provider-process-launch'
import { isProcessAlive } from '../../daemon/endpoint/identity/daemon-process-inspection'
import { getSystemCodexHomePath } from '../configuration/homes/codex-home-paths'
import { stripCodexSharedSqliteHome } from '../configuration/toml/config-toml-shared-sqlite-home'
import { parseTomlKeyPath } from '../configuration/toml/config-toml-key-path'
import { readCodexHomeFile } from '../structured/launch/codex-configured-launch-defaults'
import type { CodexAppServerLaunch } from './codex-app-server-launch'
import { codexLaunchConfigValues } from './codex-launch-config-values'

/** Older builds keep the log database in sqlite_home, beside the history every chat must share. */
const LOG_DIR_SETTING_SINCE = '0.164.0'
const LOG_DIR_FLAG_SINCE = '0.179.0'
const LOG_LOCATION_KEYS = ['log_dir', 'sqlite_home']

/** Folders are reused, never deleted: Codex itself keeps each one's database to 64 MiB, 10 days. */
const LOG_DIR_COUNT = 16
const OWNER_FILE = 'owner.pid'

const acceptedLaunches = new Set<string>()
const lastClaims = new Map<string, number>()
let claimCount = 0

/**
 * Codex gives up on a log write after waiting 5s for its database, and warns in every open chat.
 * Servers sharing one database therefore fail together whenever one of them stalls mid-write, so
 * each gets a log folder no other running server uses. Null leaves the launch alone.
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
    if (await userChoseLogLocation(launch)) {
      return null
    }
    const logDir = await claimLogDir(join(getAppEnvironment().getPath('userData'), 'codex-logs'))
    const args =
      compareAppVersions(version, LOG_DIR_FLAG_SINCE) >= 0
        ? [...launch.args, '--log-dir', logDir]
        : [...launch.args.slice(0, -1), '-c', `log_dir=${JSON.stringify(logDir)}`, 'app-server']
    return (await acceptsArgs(launch, version, args)) ? { args, logDir } : null
  } catch (error) {
    console.warn('[codex-app-server] keeping the shared log database', error)
    return null
  }
}

/** Marks the folder as in use until `pid` exits, across restarts of this app. */
export async function recordCodexLogDirOwner(logDir: string, pid: number): Promise<void> {
  await writeFile(join(logDir, OWNER_FILE), String(pid))
}

async function claimLogDir(root: string): Promise<string> {
  await ownDirectory(root)
  const dirs = Array.from({ length: LOG_DIR_COUNT }, (_, index) => join(root, String(index + 1)))
  const inUse = await Promise.all(dirs.map(ownerIsRunning))
  // Least recently claimed first, so servers still starting, with no owner recorded, stay apart.
  const [dir] = dirs
    .map((path, index) => ({ path, inUse: inUse[index], claimed: lastClaims.get(path) ?? 0 }))
    .sort((a, b) => Number(a.inUse) - Number(b.inUse) || a.claimed - b.claimed)
  lastClaims.set(dir!.path, ++claimCount)
  await ownDirectory(dir!.path)
  return dir!.path
}

async function ownerIsRunning(dir: string): Promise<boolean> {
  const pid = Number(await readFile(join(dir, OWNER_FILE), 'utf8').catch(() => ''))
  return pid > 0 && isProcessAlive(pid)
}

/** Refuses a link or junction, or a folder other users can write to. */
async function ownDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 })
  const stats = await lstat(path)
  const uid = process.getuid?.()
  if (
    !stats.isDirectory() ||
    (uid !== undefined && (stats.uid !== uid || (stats.mode & 0o022) !== 0))
  ) {
    throw new Error('The Codex log folder is a link or is not private to this user')
  }
}

/** A wrapper can report Codex's version yet refuse its arguments, so try these exact ones first. */
async function acceptsArgs(
  launch: CodexAppServerLaunch,
  version: string,
  args: readonly string[]
): Promise<boolean> {
  const key = JSON.stringify([launch.command, launch.args, version])
  if (!acceptedLaunches.has(key)) {
    const help = await codexCliOutput(
      {
        program: launch.command,
        cwd: launch.cwd,
        env: resolveProviderChildEnv(launch, process.env)
      },
      [...args, '--help']
    )
    if (!/^Usage: .*\bapp-server\b/m.test(help ?? '')) {
      return false
    }
    acceptedLaunches.add(key)
  }
  return true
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
