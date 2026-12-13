// APIMes fork layer: restart after a manual reinstall. Installing a new deb/rpm or dragging a new
// app over /Applications replaces the files under the running process, but the old process keeps
// running the old code until the user quits it. Like Chrome's upgrade detector, this checks the
// installed executable when its folder changes and restarts once the install has settled and
// nothing would be cut off. In-app updates already restart through electron-updater; Windows
// installers restart by themselves.

export type InstalledBuildIdentity = { ino: number; size: number; mtimeMs: number }

export type InstalledBuildRestartDeps = {
  /** Identity of the installed executable, or null while it is missing (mid-install). */
  readIdentity: () => Promise<InstalledBuildIdentity | null>
  /** Live terminals or agent chats that a restart would end. */
  hasBlockingWork: () => boolean
  /** True while the in-app updater or a quit is already handling the restart. */
  isRestartHandledElsewhere: () => boolean
  /** Told once when the restart waits for running work to finish. */
  notifyWaiting: () => void
  restart: () => void
}

export type InstalledBuildCheckResult = 'idle' | 'settling' | 'waiting' | 'restarting'

function sameIdentity(a: InstalledBuildIdentity | null, b: InstalledBuildIdentity | null): boolean {
  return a !== null && b !== null && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs
}

/**
 * Records the launched executable and returns the check to run after its folder changes. A
 * replacement counts only when the new identity is the same on two checks in a row, so a package
 * manager that is still writing files is never cut off.
 */
export async function createInstalledBuildRestartCheck(
  deps: InstalledBuildRestartDeps
): Promise<() => Promise<InstalledBuildCheckResult>> {
  const launched = await deps.readIdentity()
  let candidate: InstalledBuildIdentity | null = null
  let toldWaiting = false
  let restarted = false
  return async () => {
    if (restarted || launched === null) {
      return restarted ? 'restarting' : 'idle'
    }
    const current = await deps.readIdentity()
    if (current === null || sameIdentity(current, launched)) {
      candidate = null
      return current === null ? 'settling' : 'idle'
    }
    if (!sameIdentity(current, candidate)) {
      candidate = current
      return 'settling'
    }
    if (deps.isRestartHandledElsewhere()) {
      return 'idle'
    }
    if (deps.hasBlockingWork()) {
      if (!toldWaiting) {
        toldWaiting = true
        deps.notifyWaiting()
      }
      return 'waiting'
    }
    restarted = true
    deps.restart()
    return 'restarting'
  }
}

/** Delay before the next check: short while an install settles, backing off while work runs. */
export function nextCheckDelayMs(
  result: InstalledBuildCheckResult,
  attempt: number
): number | null {
  if (result === 'settling') {
    return attempt < 60 ? 5_000 : null
  }
  if (result === 'waiting') {
    return Math.min(30_000 * 2 ** Math.min(attempt, 4), 300_000)
  }
  return null
}
