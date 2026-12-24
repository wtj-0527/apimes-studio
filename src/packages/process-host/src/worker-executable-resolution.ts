import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { promisify } from 'node:util'

// Only install in a dedicated child, before loading third-party worker modules.
export function installWorkerExecutableResolution(
  resolveExecutable: (file: string) => string
): void {
  const wrap =
    (fn: (...args: never[]) => unknown) =>
    (...args: unknown[]) => {
      if (typeof args[0] === 'string') {
        args[0] = resolveExecutable(args[0])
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
