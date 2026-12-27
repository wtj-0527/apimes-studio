import { mkdirSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// The released desktop and Node CLI read these before the test can attach.
const offlineOrigin = 'https://127.0.0.1:1'
export const offlineApimesEnv = {
  APIMES_STUDIO_NO_HEARTBEAT: '1',
  DO_NOT_TRACK: '1',
  APIMES_BASE_URL: offlineOrigin,
  APIMES_STUDIO_CLOUD_API_URL: offlineOrigin,
  APIMES_STUDIO_CONNECTOR_URL: offlineOrigin,
  APIMES_STUDIO_RELAY_URL: offlineOrigin,
  APIMES_STUDIO_PUSH_GATEWAY_URL: offlineOrigin,
  APIMES_STUDIO_ARTIFACTS_API_URL: offlineOrigin
} as const

const RESTRICTED_ENV_KEYS = new Set([
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'CODEX_HOME',
  'APIMES_STUDIO_CODEX_HOME',
  'APIMES_STUDIO_CLI_BIN_DIR',
  'APIMES_STUDIO_CLI_COMMAND',
  'APIMES_STUDIO_CLI_INSTALL_PATH',
  'ZCODE_DATA_BASE_DIR',
  'ZCODE_PERSONAL_PROVIDER_CONFIG_FILE',
  // Why: Orca's spawn hook writes Claude folder trust into the config this names.
  'CLAUDE_CONFIG_DIR',
  'APIMES_STUDIO_E2E_USER_DATA_DIR',
  'APIMES_STUDIO_E2E_HOME_DIR',
  'APIMES_STUDIO_DISABLE_MACOS_LOGIN_SHELL',
  'ZDOTDIR',
  'APIMES_STUDIO_ORIG_ZDOTDIR',
  'BASH_ENV',
  'ENV'
])

type ElectronHomeIsolationOptions = {
  inheritedEnv: NodeJS.ProcessEnv
  launchEnv: NodeJS.ProcessEnv
  extraEnv: Record<string, string>
  userDataDir: string
  realHome?: string
}

export type ElectronHomeIsolation = {
  // Playwright's electron.launch rejects unset (undefined) env entries.
  env: Record<string, string>
  isolatedHome: string
  realHome: string
}

function normalizeComparablePath(candidatePath: string, platform = process.platform): string {
  const normalized = path.resolve(candidatePath)
  return platform === 'win32' ? normalized.toLowerCase() : normalized
}

export function areSameHomePath(left: string, right: string, platform = process.platform): boolean {
  return normalizeComparablePath(left, platform) === normalizeComparablePath(right, platform)
}

function assertOverlayDoesNotReplaceIsolation(
  overlay: NodeJS.ProcessEnv | Record<string, string>,
  overlayName: string
): void {
  const restrictedKey = Object.keys(overlay).find((key) =>
    RESTRICTED_ENV_KEYS.has(key.toUpperCase())
  )
  if (restrictedKey) {
    throw new Error(`${overlayName}.${restrictedKey} cannot override the E2E home boundary`)
  }
}

function definedEnvEntries(env: NodeJS.ProcessEnv): [string, string][] {
  return Object.entries(env).flatMap(([key, value]) => (value === undefined ? [] : [[key, value]]))
}

function stripAmbientHomeAndCodexEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const clean = Object.fromEntries(
    definedEnvEntries(env).filter(([key]) => !RESTRICTED_ENV_KEYS.has(key.toUpperCase()))
  )
  const hostBin = env.APIMES_STUDIO_CLI_BIN_DIR
  if (hostBin && clean.PATH) {
    clean.PATH = clean.PATH.split(path.delimiter)
      .filter((dir) => !areSameHomePath(dir, hostBin))
      .join(path.delimiter)
  }
  return clean
}

export function createElectronHomeIsolation({
  inheritedEnv,
  launchEnv,
  extraEnv,
  userDataDir,
  realHome = os.homedir()
}: ElectronHomeIsolationOptions): ElectronHomeIsolation {
  assertOverlayDoesNotReplaceIsolation(launchEnv, 'launchEnv')
  assertOverlayDoesNotReplaceIsolation(extraEnv, 'orcaAppExtraEnv')

  const requestedIsolatedHome = path.join(userDataDir, 'home')
  mkdirSync(requestedIsolatedHome, { recursive: true, mode: 0o700 })
  // Canonicalize macOS symlinks/Windows 8.3 aliases like git or worktree path comparisons miss new rows.
  const isolatedHome = realpathSync.native(requestedIsolatedHome)
  // Create roaming AppData before Electron 43’s Windows home lookup, which otherwise crashes with 0xFFFF7003.
  if (process.platform === 'win32') {
    mkdirSync(path.join(isolatedHome, 'AppData', 'Roaming'), { recursive: true })
    mkdirSync(path.join(isolatedHome, 'AppData', 'Local'), { recursive: true })
  }
  // Refuse real HOME before launch; userData isolation alone does not change app.getPath(home).
  if (areSameHomePath(isolatedHome, realHome)) {
    throw new Error('Refusing to launch E2E with the developer home as its isolated HOME')
  }

  return {
    isolatedHome,
    realHome,
    env: {
      ...stripAmbientHomeAndCodexEnv(inheritedEnv),
      // Before the test's own env: a spec may point these at its loopback server.
      ...offlineApimesEnv,
      ...Object.fromEntries(definedEnvEntries(launchEnv)),
      ...extraEnv,
      // Packaged serve otherwise replaces the first Studio launcher it finds on PATH.
      ...(process.platform !== 'win32'
        ? { APIMES_STUDIO_CLI_INSTALL_PATH: path.join(isolatedHome, '.local', 'bin', 'apimes') }
        : {}),
      HOME: isolatedHome,
      USERPROFILE: isolatedHome,
      APIMES_STUDIO_E2E_USER_DATA_DIR: userDataDir,
      APIMES_STUDIO_E2E_HOME_DIR: isolatedHome,
      // macOS login resets HOME to the native account before the shell starts.
      ...(process.platform === 'darwin' ? { APIMES_STUDIO_DISABLE_MACOS_LOGIN_SHELL: '1' } : {})
    }
  }
}

export function assertElectronResolvedIsolatedHome(
  actualHome: string,
  isolation: Pick<ElectronHomeIsolation, 'isolatedHome' | 'realHome'>
): void {
  if (
    !areSameHomePath(actualHome, isolation.isolatedHome) ||
    areSameHomePath(actualHome, isolation.realHome)
  ) {
    // Safety failures reach shared CI artifacts; omit native usernames/home paths.
    throw new Error('Electron E2E HOME escaped the disposable profile boundary')
  }
}
