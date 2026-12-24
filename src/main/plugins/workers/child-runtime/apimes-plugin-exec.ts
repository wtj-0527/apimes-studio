// apimes-rename: keep plugin CLI protocol
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { promisify } from 'node:util'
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
  const wrap =
    (fn: (...args: never[]) => unknown) =>
    (...args: unknown[]) => {
      if (typeof args[0] === 'string') {
        args[0] = pluginExecutable(args[0], process.platform, launcher)
      }
      return Reflect.apply(fn, childProcess, args)
    }
  for (const key of ['execFile', 'execFileSync', 'spawn', 'spawnSync'] as const) {
    const wrapped = wrap(childProcess[key])
    if (key === 'execFile') {
      Object.defineProperty(wrapped, promisify.custom, {
        value: wrap(promisify(childProcess.execFile))
      })
    }
    Object.assign(childProcess, { [key]: wrapped })
  }
  syncBuiltinESMExports()
}
