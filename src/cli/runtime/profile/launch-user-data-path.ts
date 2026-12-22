import { devProfilePaths } from '../../../shared/branding/apimes-dev-profile'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { SERVE_USER_DATA_PATH_ENV } from '../../../shared/remote-runtime/serve-supervisor/serve-user-data-path'
import { getPlatformUserDataPath } from './metadata'

/** Dev builds read APIMES_STUDIO_DEV_USER_DATA_PATH rather than --user-data-dir. */
function launchesDevApp(env: NodeJS.ProcessEnv): boolean {
  return env.APIMES_STUDIO_APP_EXECUTABLE_NEEDS_APP_ROOT === '1'
}

/** Resolve absolutely: the launched child runs from the app root, not the caller’s cwd. */
export function resolveLaunchUserDataPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.APIMES_STUDIO_USER_DATA_PATH) {
    return resolve(env.APIMES_STUDIO_USER_DATA_PATH)
  }
  if (launchesDevApp(env)) {
    if (env.APIMES_STUDIO_DEV_USER_DATA_PATH) {
      return resolve(env.APIMES_STUDIO_DEV_USER_DATA_PATH)
    }
    const candidates = devProfilePaths(dirname(getPlatformUserDataPath()))
    return resolve(candidates.find(existsSync) ?? candidates[0])
  }
  return getPlatformUserDataPath()
}

/** Pin the profile through both packaged and dev entry points. */
export function pinLaunchUserDataPath(
  args: string[],
  env: NodeJS.ProcessEnv,
  userDataPath: string
): { args: string[]; env: NodeJS.ProcessEnv } {
  const pinnedEnv: NodeJS.ProcessEnv = { ...env, APIMES_STUDIO_USER_DATA_PATH: userDataPath }
  if (launchesDevApp(env)) {
    pinnedEnv.APIMES_STUDIO_DEV_USER_DATA_PATH = userDataPath
  }
  return { args: [...args, `--user-data-dir=${userDataPath}`], env: pinnedEnv }
}

/** Serve checks this profile before acquiring its instance lock. */
export function pinServeUserDataPath(
  args: string[],
  env: NodeJS.ProcessEnv,
  userDataPath: string
): { args: string[]; env: NodeJS.ProcessEnv } {
  const pinned = pinLaunchUserDataPath(args, env, userDataPath)
  return { args: pinned.args, env: { ...pinned.env, [SERVE_USER_DATA_PATH_ENV]: userDataPath } }
}
