import { watch } from 'node:fs'
import { mkdir, open } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { parseWindowsInstallLockPid } from '../../../shared/remote-runtime/serve-supervisor/serve-bundle-coordination'
export async function readWindowsInstallLock(
  lockPath: string
): Promise<{ pid: number; mtimeMs: number } | null> {
  let handle: Awaited<ReturnType<typeof open>> | null = null
  try {
    handle = await open(lockPath, 'r')
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size === 0 || stat.size > 64) {
      return null
    }
    const pid = parseWindowsInstallLockPid(await handle.readFile('utf8'))
    return pid === null ? null : { pid, mtimeMs: stat.mtimeMs }
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

export async function watchWindowsInstallLock(
  lockPath: string,
  onChange: () => void,
  onError: () => void
): Promise<(() => void) | null> {
  const dir = dirname(lockPath)
  const lockName = basename(lockPath).toLowerCase()
  try {
    await mkdir(dir, { recursive: true })
    const watcher = watch(dir, { persistent: false }, (_event, filename) => {
      if (!filename || String(filename).toLowerCase() === lockName) {
        onChange()
      }
    })
    watcher.on('error', () => {
      watcher.close()
      onError()
    })
    return () => watcher.close()
  } catch {
    return null
  }
}
