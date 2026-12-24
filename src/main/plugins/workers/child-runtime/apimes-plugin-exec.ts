// apimes-rename: keep plugin CLI protocol
import { installWorkerExecutableResolution } from '@orca/process-host/worker-executable-resolution'
import { win32, posix } from 'node:path'

export function pluginExecutable(
  file: string,
  platform: NodeJS.Platform,
  launcher: string
): string {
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
  if (!launcher) {
    return
  }
  installWorkerExecutableResolution((file) => pluginExecutable(file, process.platform, launcher))
}
