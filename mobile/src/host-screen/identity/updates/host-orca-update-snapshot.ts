import { hasReachedAppVersion } from '../../../../../src/shared/app-lifecycle/identity/app-version'
import type { HostOrcaUpdate } from './host-orca-update-entry'
import type { RemoteServerUpdaterSnapshot } from '../../../../../src/shared/remote-runtime/host-catalog/remote-server-update'

/** The version the computer's updater offers, has downloading or has ready, if any. */
export function offeredOrcaVersion(snapshot: RemoteServerUpdaterSnapshot | null): string | null {
  const status = snapshot?.status
  return status?.state === 'available' ||
    status?.state === 'downloading' ||
    status?.state === 'downloaded'
    ? status.version
    : null
}

/** Two reads of the computer's updater that would show the same row. */
function sameSnapshot(
  a: RemoteServerUpdaterSnapshot | null,
  b: RemoteServerUpdaterSnapshot
): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function withStudioSnapshot(
  update: HostOrcaUpdate,
  snapshot: RemoteServerUpdaterSnapshot
): HostOrcaUpdate {
  const previous = update.snapshot
  if (sameSnapshot(previous, snapshot)) {
    return update
  }
  const expected = previous?.card?.restartVersion
  const cardUpdated =
    snapshot.status.state === 'idle' &&
    !!previous &&
    (previous.runtimeId === snapshot.runtimeId
      ? !!update.cardUpdated
      : !!expected && hasReachedAppVersion(snapshot.appVersion, expected))
  const previousNotice = update.updateNotice
  const failed = snapshot.status.state === 'error'
  const target = failed
    ? (previousNotice?.version ?? snapshot.card?.restartVersion)
    : snapshot.card?.restartVersion
  const sameAttempt =
    previous?.runtimeId === snapshot.runtimeId &&
    previousNotice?.version === target &&
    (failed || previous?.status.state !== 'error')
  const updateNotice =
    !target || cardUpdated
      ? undefined
      : sameAttempt
        ? previousNotice
        : { version: target, dismissed: false }
  return { ...update, snapshot, cardUpdated, updateNotice }
}

const delayed = (snapshot: RemoteServerUpdaterSnapshot): boolean =>
  snapshot.status.state === 'not-available' && snapshot.status.delayedUpdate !== undefined

/** What a new read changes: the row, only the computer's own update steps (no list shows those), or nothing. */
export function snapshotChange(
  before: RemoteServerUpdaterSnapshot | null,
  after: RemoteServerUpdaterSnapshot
): 'row' | 'steps' | null {
  if (before === null || !sameSnapshot(before, after)) {
    return 'row'
  }
  return delayed(before) === delayed(after) &&
    before.support.manualOnly === after.support.manualOnly
    ? null
    : 'steps'
}

/** Identity of one followed update: compared by reference, never read. */
export type SnapshotReadOwner = Record<string, never>

// Updater status reads per computer in use: the newest one started so far, and the newest shown.
const snapshotReads = new WeakMap<SnapshotReadOwner, { started: number; shown: number }>()

/** Numbers a status read, so a slower older one can't replace what a newer one already showed. */
export function startSnapshotRead(owner: SnapshotReadOwner): number {
  const reads = snapshotReads.get(owner) ?? { started: 0, shown: 0 }
  reads.started += 1
  snapshotReads.set(owner, reads)
  return reads.started
}

/** True once for the newest read to land; an older one landing later is dropped. */
export function claimSnapshotRead(owner: SnapshotReadOwner, readNumber: number): boolean {
  const reads = snapshotReads.get(owner)
  if (!reads || readNumber <= reads.shown) {
    return false
  }
  reads.shown = readNumber
  return true
}
