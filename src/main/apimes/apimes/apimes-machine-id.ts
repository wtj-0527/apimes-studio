// APIMes fork layer (docs/apimes/FORK.md): which machine signs in to APIMes, so signing in again on the
// same machine (typically after a reinstall, which loses the old key without signing it out)
// replaces its device on APIMes 「我的设备」 instead of adding another card. The OS machine id
// (/etc/machine-id, Windows MachineGuid, macOS IOPlatformUUID) survives reinstalls; it is read
// asynchronously, as upstream's managed-hook-owner-identity.ts does, and only a salted SHA-256 of
// it leaves the machine.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { runProcess } from '@orca/process-host'
import { windowsSystem32Binary } from '@orca/process-host/windows-system-binary'
import { parseDarwinPlatformUuid } from '../../persistence/profile-state/access/profile-state-access-identity'

const SALT = 'APIMes Studio device sign-in\0'

/** stdout of a short OS query; runProcess resolves non-zero exits, so they read as no id. */
async function query(program: string, args: readonly string[]): Promise<string> {
  const result = await runProcess({ program, args, timeoutMs: 1_000, maxOutputBytes: 64 * 1024 })
  return result.code === 0 ? result.stdout : ''
}

/** The OS machine id, or null when the OS gives no usable one. */
export async function readOsMachineId(
  platform: NodeJS.Platform = process.platform
): Promise<string | null> {
  try {
    if (platform === 'linux') {
      const value = (await readFile('/etc/machine-id', 'utf8')).trim()
      return /^[a-f0-9]{32}$/.test(value) && !/^0+$/.test(value) ? value : null
    }
    if (platform === 'win32') {
      const stdout = await query(windowsSystem32Binary('reg.exe'), [
        'query',
        'HKLM\\SOFTWARE\\Microsoft\\Cryptography',
        '/v',
        'MachineGuid'
      ])
      const guid = /^\s*MachineGuid\s+REG_\w+\s+(.+?)\s*$/im.exec(stdout)?.[1]?.toLowerCase()
      return guid &&
        /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(guid) &&
        !/^[0-]+$/.test(guid)
        ? `win32-machine-guid:${guid}`
        : null
    }
    if (platform === 'darwin') {
      return parseDarwinPlatformUuid(
        await query('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'])
      )
    }
  } catch {
    // No readable id: sign in without one, so APIMes never merges devices on a guess.
  }
  return null
}

/** 64 hex chars for this machine; null when the OS gives no usable machine id. */
export async function apimesMachineId(
  readMachineId: () => Promise<string | null> = readOsMachineId
): Promise<string | null> {
  const id = await readMachineId()
  return id
    ? createHash('sha256')
        .update(SALT + id)
        .digest('hex')
    : null
}
