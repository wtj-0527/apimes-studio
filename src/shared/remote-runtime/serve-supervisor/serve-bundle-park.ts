import {
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import {
  ackFileName,
  acksDir,
  bundleCoordinationDir,
  bundleInfoPlistPath,
  decideServeParkHold,
  formatBundleIdentity,
  isProcessAlive,
  isServeSupervisorLabel,
  macAppBundleOf,
  parkRecordPath,
  parseServeParkRecord,
  supervisorsDir,
  SERVE_COORDINATION_PROTOCOL,
  type ServeParkRecord,
  type ServeSupervisorRegistration,
  macCoordinationRoots
} from './serve-bundle-coordination'
import { homedir } from 'node:os'

/** The supervisor's half of the desktop-install park protocol. */
export type ServeBundlePark = {
  heartbeat: (childPid: number | null) => void
  unregister: () => void
  /** A park the installer is asking for now, or null. */
  pendingPark: () => { ack: () => void } | null
  /** True while the shared record says this bundle must stay stopped. */
  holds: () => boolean
}

function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 })
  renameSync(temporary, path)
}

/** Cap coordination JSON reads so oversized or adversarial files never stall startup or supervisors. */
export const MAX_COORDINATION_JSON_BYTES = 64 * 1024

export function readBoundedRegularFileUtf8Sync(
  filePath: string,
  maxBytes = MAX_COORDINATION_JSON_BYTES
): string | null {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    return null
  }
  let fd: number | null = null
  try {
    // O_NONBLOCK avoids blocking forever on a FIFO; fstat then rejects any non-regular entry.
    fd = openSync(
      filePath,
      constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0)
    )
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > maxBytes) {
      return null
    }
    const buf = Buffer.allocUnsafe(maxBytes)
    let offset = 0
    while (offset < maxBytes) {
      const bytesRead = readSync(fd, buf, offset, maxBytes - offset, offset)
      if (bytesRead === 0) {
        break
      }
      offset += bytesRead
    }
    if (offset === maxBytes && fstatSync(fd).size > maxBytes) {
      return null
    }
    return buf.subarray(0, offset).toString('utf8')
  } catch {
    return null
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        // Ignore close errors after failed or rejected reads.
      }
    }
  }
}

export function readJsonFileSync(path: string, maxBytes = MAX_COORDINATION_JSON_BYTES): unknown {
  const raw = readBoundedRegularFileUtf8Sync(path, maxBytes)
  if (raw === null) {
    return null
  }
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export function resolveRealPathSync(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

export function resolveRealMacAppBundleSync(executable: string): string | null {
  const bundle = macAppBundleOf(executable)
  return bundle ? resolveRealPathSync(bundle) : null
}

export function readServeParkRecordSync(dir: string): ServeParkRecord | null {
  return parseServeParkRecord(readJsonFileSync(parkRecordPath(dir)))
}

export function readMacBundleIdentitySync(bundlePath: string): string {
  try {
    return formatBundleIdentity(statSync(bundleInfoPlistPath(bundlePath)))
  } catch {
    return formatBundleIdentity(null)
  }
}

/** Only installer-known launchd supervisors participate; unmanaged servers retain install refusal.
 * label supports owners that restart their own child, such as orcad. */
export function openServeBundlePark(input: {
  executable: string
  label?: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  roots?: ReturnType<typeof macCoordinationRoots>
  now?: () => number
}): ServeBundlePark | null {
  const env = input.env ?? process.env
  const label = input.label ?? env.XPC_SERVICE_NAME
  if ((input.platform ?? process.platform) !== 'darwin' || !isServeSupervisorLabel(label)) {
    return null
  }
  const realBundle = resolveRealMacAppBundleSync(input.executable)
  if (!realBundle) {
    return null
  }
  const now = input.now ?? Date.now
  const { primary, alternate } = input.roots ?? macCoordinationRoots(homedir())
  const dir = bundleCoordinationDir(realBundle, primary)
  const dirs = alternate ? [dir, bundleCoordinationDir(realBundle, alternate)] : [dir]
  const acknowledged = new Map<string, string>()
  const activeRecord = (source: string): ServeParkRecord | null => {
    const record = readServeParkRecordSync(source)
    if (!record || record.phase === 'unpark') {
      return null
    }
    return decideServeParkHold(record, {
      now: now(),
      installerAlive: record.phase === 'park' && isProcessAlive(record.installerPid),
      bundleNow:
        record.phase === 'commit' ? readMacBundleIdentitySync(realBundle) : record.bundleBefore
    }) === 'hold'
      ? record
      : null
  }
  const registrationPath = join(supervisorsDir(dir), `${process.pid}.json`)
  return {
    heartbeat: (childPid) => {
      const registration: ServeSupervisorRegistration = {
        protocol: SERVE_COORDINATION_PROTOCOL,
        pid: process.pid,
        childPid,
        heartbeatAt: now(),
        label
      }
      try {
        writeJsonAtomic(registrationPath, registration)
      } catch {
        // Unregistered is safe: the installer then refuses, exactly as before this protocol.
      }
    },
    unregister: () => {
      try {
        rmSync(registrationPath, { force: true })
      } catch {
        // A leftover registration goes stale on its own heartbeat.
      }
    },
    pendingPark: () => {
      const pending = new Map<string, string>()
      for (const source of dirs) {
        const record = activeRecord(source)
        if (
          record?.phase === 'park' &&
          record.supervisorPids.includes(process.pid) &&
          /^[a-zA-Z0-9_-]+$/.test(record.attemptId) &&
          acknowledged.get(source) !== record.attemptId
        ) {
          pending.set(source, record.attemptId)
        }
      }
      if (!pending.size) {
        return null
      }
      return {
        ack: () => {
          for (const [source, attemptId] of pending) {
            const record = activeRecord(source)
            if (
              record?.phase !== 'park' ||
              record.attemptId !== attemptId ||
              !record.supervisorPids.includes(process.pid)
            ) {
              continue
            }
            try {
              writeJsonAtomic(join(acksDir(source), ackFileName(attemptId, process.pid)), {
                pid: process.pid,
                at: now()
              })
              acknowledged.set(source, attemptId)
            } catch {
              // Retry on a later poll without losing the other directory's acknowledgement.
            }
          }
        }
      }
    },
    holds: () => dirs.some((source) => activeRecord(source) !== null)
  }
}
