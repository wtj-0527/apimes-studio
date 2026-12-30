import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, win32 } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import { parseCodexCliVersion } from '#shared/agent-launch/startup/codex-cli-installation'
import { compareAppVersions } from '#shared/app-lifecycle/identity/app-version'
import { removeTree } from '#shared/file-write/windows-transient-lock-removal'
import { resolveProviderChildEnv } from '../../provider-process/provider-process-launch'
import { isProcessAlive } from '../../daemon/endpoint/identity/daemon-process-inspection'
import {
  getOrcaUserDataPath,
  getSystemCodexHomePath
} from '../configuration/homes/codex-home-path-resolution'
import { stripCodexSharedSqliteHome } from '../configuration/toml/config-toml-shared-sqlite-home'
import { parseTomlKeyPath } from '../configuration/toml/config-toml-key-path'
import { readCodexHomeFile } from '../structured/launch/codex-configured-launch-defaults'
import type { CodexAppServerLaunch } from './codex-app-server-launch'
import { codexLaunchConfigValues } from './codex-launch-config-values'

/** Older builds keep the log database in sqlite_home, beside the history every chat must share. */
const LOG_DIR_SETTING_SINCE = '0.164.0'
const LOG_DIR_FLAG_SINCE = '0.179.0'
const LOG_LOCATION_KEYS = ['log_dir', 'sqlite_home']

const OWNER_FILE = 'owner.pid'
const FINISHED_KEPT = 8
const FINISHED_KEPT_BYTES = 128 * 1024 * 1024
/** A folder with no owner may belong to a server whose start is still being recorded. */
const UNOWNED_KEPT_MS = 24 * 60 * 60 * 1000

/**
 * Codex gives up on a log write after waiting 5s for its database, and warns in every open chat.
 * Servers sharing one database therefore fail together whenever one of them stalls mid-write, so
 * each gets its own log folder. Null leaves the launch alone.
 */
export async function ownCodexLogDir(
  launch: CodexAppServerLaunch,
  codexVersion: string | null | undefined
): Promise<{ args: string[]; logDir: string } | null> {
  const version = parseCodexCliVersion(codexVersion)
  if (
    version === null ||
    compareAppVersions(version, LOG_DIR_SETTING_SINCE) < 0 ||
    launch.args.at(-1) !== 'app-server' ||
    (await userChoseLogLocation(launch))
  ) {
    return null
  }
  const logDir = join(getOrcaUserDataPath(), 'codex-logs', randomUUID())
  const args =
    compareAppVersions(version, LOG_DIR_FLAG_SINCE) >= 0
      ? [...launch.args, '--log-dir', logDir]
      : [...launch.args.slice(0, -1), '-c', `log_dir=${JSON.stringify(logDir)}`, 'app-server']
  return { args, logDir }
}

async function userChoseLogLocation(launch: CodexAppServerLaunch): Promise<boolean> {
  const named = codexLaunchConfigValues(launch.args).some((value) =>
    LOG_LOCATION_KEYS.includes(parseTomlKeyPath(value)?.segments[0] ?? '')
  )
  const env = resolveProviderChildEnv(launch, process.env)
  if (named || env.CODEX_SQLITE_HOME?.trim()) {
    return true
  }
  const systemConfigDir =
    process.platform === 'win32'
      ? win32.join(env.ProgramData ?? 'C:\\ProgramData', 'OpenAI', 'Codex')
      : '/etc/codex'
  try {
    const configs = await Promise.all(
      [env.CODEX_HOME || getSystemCodexHomePath(), systemConfigDir].map((home) =>
        readCodexHomeFile(home, 'config.toml')
      )
    )
    return configs.some((config) => {
      const settings = parseToml(stripCodexSharedSqliteHome(config.replace(/^\uFEFF/, '')))
      return LOG_LOCATION_KEYS.some((key) => settings[key] !== undefined)
    })
  } catch {
    // A config this app can't read may name a location.
    return true
  }
}

/** Marks the folder as `pid`'s until it exits, then trims what finished servers left. */
export async function recordCodexLogDirOwner(logDir: string, pid: number): Promise<void> {
  await mkdir(logDir, { recursive: true, mode: 0o700 })
  await writeFile(join(logDir, OWNER_FILE), String(pid))
  await trimFinishedCodexLogDirs(dirname(logDir))
}

async function trimFinishedCodexLogDirs(root: string): Promise<void> {
  const entries = await readdir(root, { withFileTypes: true })
  const dirs = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => finishedLogDir(join(root, entry.name)).catch(() => null))
  )
  const finished = dirs.filter((dir) => dir !== null).sort((a, b) => b.usedAt - a.usedAt)
  let bytes = 0
  for (const [index, dir] of finished.entries()) {
    bytes += dir.bytes
    if (index >= FINISHED_KEPT || bytes > FINISHED_KEPT_BYTES) {
      await removeTree(dir.path).catch(() => {})
    }
  }
}

/** Null while its server may still be running: deleting a live one's folder would break its logs. */
async function finishedLogDir(
  path: string
): Promise<{ path: string; usedAt: number; bytes: number } | null> {
  const pid = Number(await readFile(join(path, OWNER_FILE), 'utf8').catch(() => ''))
  if (pid > 0 && isProcessAlive(pid)) {
    return null
  }
  const names = await readdir(path)
  const stats = await Promise.all(
    [path, ...names.map((name) => join(path, name))].map((p) => stat(p))
  )
  const usedAt = Math.max(...stats.map((each) => each.mtimeMs))
  if (!(pid > 0) && Date.now() - usedAt < UNOWNED_KEPT_MS) {
    return null
  }
  return { path, usedAt, bytes: stats.reduce((total, each) => total + each.size, 0) }
}
