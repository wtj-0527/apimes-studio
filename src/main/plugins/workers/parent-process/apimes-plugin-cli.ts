// apimes-rename: keep plugin CLI protocol
import { lstatSync, mkdirSync, readFileSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import { writeFileAtomically } from '../../../filesystem/atomic-file-publication'
import {
  fitWindowsPathSegments,
  WINDOWS_SAFE_PATH_MAX_CHARS
} from '../../../../shared/shell/launch/windows-path-budget'
import type { AppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import { resolveDesktopAppResourcesPath } from '../../../../shared/runtime/desktop-bun-aot-runtime'
import { quotePosixShell } from '../../../../shared/shell/launch/shell-argument-quoting'
import { getBundledLauncherPath } from '../../../cli/packaged-assets/bundled-cli-launcher-path'

const directories = new Map<string, string>()

function pluginCliNames(platform: NodeJS.Platform): string[] {
  if (platform === 'win32') {
    return ['orca.exe']
  }
  return platform === 'linux' ? ['orca', 'orca-ide'] : ['orca']
}

function install(profile: string, launcher: string, devRoot?: string): string {
  const cached = directories.get(profile)
  if (cached) {
    return cached
  }
  const windows = process.platform === 'win32'
  const dir = join(profile, process.platform === 'linux' ? 'linux-orca-cli-shim' : 'plugin-cli')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!lstatSync(dir).isDirectory() || dir.includes(delimiter)) {
    throw new Error('Unsafe plugin CLI directory')
  }
  for (const name of pluginCliNames(process.platform)) {
    const target = join(dir, name)
    if (windows) {
      const binary = devRoot
        ? join(devRoot, 'native', 'windows-cli-launcher', '.build', 'orca.exe')
        : launcher
      const entry = devRoot ? `plugin-entry=${join(devRoot, 'out', 'cli', 'index.js')}\n` : ''
      writeFileAtomically(target, readFileSync(binary))
      writeFileAtomically(
        join(dir, 'apimes-launcher.cfg'),
        `${entry}plugin-cli=${launcher}\nuser-data=${profile}\n`
      )
    } else {
      writeFileAtomically(
        target,
        `#!/bin/sh\nunset APIMES_STUDIO_CLI_COMMAND\nexport APIMES_STUDIO_USER_DATA_PATH=${quotePosixShell(profile)}\nexec ${quotePosixShell(launcher)} --apimes-plugin-cli "$@"\n`,
        { mode: 0o700 }
      )
    }
  }
  directories.set(profile, dir)
  return dir
}

export function addPluginCli(env: Record<string, string>, app: AppEnvironment): void {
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
  const dir = install(profile, launcher, devRoot)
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
