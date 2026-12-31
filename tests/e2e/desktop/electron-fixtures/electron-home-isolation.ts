import os from 'node:os'
import path from 'node:path'
import {
  HOME_ENV_KEYS,
  isolatedHomeEnvironment
} from '../../../../config/scripts/test-runtime/environment/isolated-home-environment.mjs'
import { hideInheritedAgentPrograms } from './agent-free-path'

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
  const restrictedKey = Object.keys(overlay).find((key) => HOME_ENV_KEYS.has(key.toUpperCase()))
  if (restrictedKey) {
    throw new Error(`${overlayName}.${restrictedKey} cannot override the E2E home boundary`)
  }
}

function definedEnvEntries(env: NodeJS.ProcessEnv): [string, string][] {
  return Object.entries(env).flatMap(([key, value]) => (value === undefined ? [] : [[key, value]]))
}

/** The host app's own CLI folder must not shadow the test build's. */
function withoutHostCliPath(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const hostBin = env.APIMES_STUDIO_CLI_BIN_DIR
  if (!hostBin || !env.PATH) {
    return env
  }
  const kept = env.PATH.split(path.delimiter).filter((dir) => !areSameHomePath(dir, hostBin))
  return { ...env, PATH: kept.join(path.delimiter) }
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

  const hostEnv = withoutHostCliPath(inheritedEnv)
  const isolatedEnv = isolatedHomeEnvironment(hostEnv, userDataDir)
  const isolatedHome = isolatedEnv.HOME
  // Refuse real HOME before launch; userData isolation alone does not change app.getPath(home).
  if (areSameHomePath(isolatedHome, realHome)) {
    throw new Error('Refusing to launch E2E with the developer home as its isolated HOME')
  }

  const requestedEnv: Record<string, string> = {
    ...isolatedEnv,
    // Before the test's own env: a spec may point these at its loopback server.
    ...offlineApimesEnv,
    ...Object.fromEntries(definedEnvEntries(launchEnv)),
    ...extraEnv
  }
  if (process.platform !== 'win32' && requestedEnv.PATH) {
    requestedEnv.PATH = hideInheritedAgentPrograms({
      inheritedPath: hostEnv.PATH ?? '',
      requestedPath: requestedEnv.PATH,
      isolatedHome
    })
  }

  return {
    isolatedHome,
    realHome,
    env: {
      ...requestedEnv,
      // Packaged serve otherwise replaces the first Studio launcher it finds on PATH.
      ...(process.platform !== 'win32'
        ? { APIMES_STUDIO_CLI_INSTALL_PATH: path.join(isolatedHome, '.local', 'bin', 'apimes') }
        : {}),
      APIMES_STUDIO_E2E_USER_DATA_DIR: userDataDir,
      APIMES_STUDIO_E2E_HOME_DIR: isolatedHome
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
