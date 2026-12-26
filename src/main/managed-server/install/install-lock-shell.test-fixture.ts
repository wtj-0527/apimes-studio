import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { deepStrictEqual } from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const timedOut = new WeakSet<ChildProcessWithoutNullStreams>()

function signalGroup(pid: number, signal: 0 | 'SIGKILL'): boolean {
  try {
    process.kill(-pid, signal)
    return true
  } catch (error) {
    // Darwin can deny a zero-signal probe during group teardown. Keep waiting until ESRCH.
    if (signal === 0 && error instanceof Error && 'code' in error && error.code === 'EPERM') {
      return true
    }
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') {
      return false
    }
    throw error
  }
}

export function startLockShell(
  command: string,
  env?: NodeJS.ProcessEnv
): ChildProcessWithoutNullStreams {
  const child = spawn('/bin/sh', ['-c', command], { env, detached: true })
  const pid = child.pid
  if (pid !== undefined) {
    // A wedged shell may never reach its own flock deadline or the test's finally.
    const deadline = setTimeout(() => {
      timedOut.add(child)
      signalGroup(pid, 'SIGKILL')
    }, 25000)
    child.once('exit', () => clearTimeout(deadline))
  }
  return child
}

export async function stopLockShells(children: ChildProcessWithoutNullStreams[]): Promise<void> {
  const groups = children.flatMap(({ pid }) => (pid === undefined ? [] : [pid]))
  for (const group of groups) {
    signalGroup(group, 'SIGKILL')
  }
  const remaining = () => groups.filter((group) => signalGroup(group, 0))
  for (let i = 0; i < 100 && remaining().length; i++) {
    await delay(25)
  }
  deepStrictEqual(remaining(), [], 'lock shell process groups must exit')
  deepStrictEqual(
    children.filter((child) => timedOut.has(child)).map((child) => child.pid),
    [],
    'lock shell exceeded deadline'
  )
}

// A Mac lacks the Linux guest's /proc. Expose only the spawned child's real argv, keyed by pid.
export function withGuestProc(
  command: string,
  lock: string,
  child: ChildProcessWithoutNullStreams
): string {
  if (process.platform !== 'darwin') {
    return command
  }
  const folder = join(lock, 'proc', String(child.pid))
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'cmdline'), [...child.spawnargs, ''].join('\0'))
  return command.replace('"/proc/$holder_pid/cmdline"', '"./proc/$holder_pid/cmdline"')
}
