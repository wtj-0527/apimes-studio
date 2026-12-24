// apimes-rename: keep plugin CLI protocol
import { installWorkerExecutableResolution } from '@orca/process-host/worker-executable-resolution'
import { bindPluginFiles } from './apimes-plugin-files'
import { win32, posix } from 'node:path'

export function pluginExecutable(
  file: string,
  platform: NodeJS.Platform,
  launcher: string,
  currentCli?: string
): string {
  if (
    currentCli &&
    (platform === 'win32'
      ? win32.isAbsolute(file) &&
        win32.normalize(file).toLowerCase() === win32.normalize(currentCli).toLowerCase()
      : posix.isAbsolute(file) && file === currentCli)
  ) {
    return launcher
  }
  const name = platform === 'win32' ? win32.basename(file).toLowerCase() : posix.basename(file)
  return name === 'orca' ||
    (platform === 'linux' && name === 'orca-ide') ||
    (platform === 'win32' && name === 'orca.exe')
    ? launcher
    : file
}

// Some workers try an installed app's absolute path before consulting PATH.
export function bindPluginCli(): void {
  const launcher = process.env.ORCA_CLI_COMMAND
  const bots = process.env.APIMES_STUDIO_PLUGIN_BOTS_PATH
  const profile = process.env.APIMES_STUDIO_USER_DATA_PATH
  delete process.env.APIMES_STUDIO_PLUGIN_BOTS_PATH
  if (profile && bots) {
    bindPluginFiles(profile, bots, launcher, process.env.ORCA_APP_RESOURCES_PATH)
  }
  if (!launcher) {
    return
  }
  const target = process.env.APIMES_STUDIO_PLUGIN_CLI_TARGET
  delete process.env.APIMES_STUDIO_PLUGIN_CLI_TARGET
  installWorkerExecutableResolution((file) =>
    pluginExecutable(file, process.platform, launcher, target)
  )
}
