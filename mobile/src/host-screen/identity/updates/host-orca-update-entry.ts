import type {
  RemoteServerUpdateRestartImpact,
  RemoteServerUpdaterSnapshot
} from '../../../../../src/shared/remote-runtime/host-catalog/remote-server-update'
import type {
  RemoteServerUpdateEntry,
  RemoteServerUpdateTiming
} from '../../../../../src/shared/remote-runtime/host-updates/remote-server-update-entry'
import { offeredOrcaVersion } from './host-orca-update-snapshot'

// A phone polls gently: once a second is enough to move a progress bar and see the restart.
export const PHONE_UPDATE_TIMING: RemoteServerUpdateTiming = {
  operationTimeoutMs: 10 * 60 * 1000,
  reconnectTimeoutMs: 3 * 60 * 1000,
  pollIntervalMs: 1000
}

/** A fresh update from what the computer's updater offers now. */
export function startEntry(
  hostId: string,
  name: string,
  snapshot: RemoteServerUpdaterSnapshot
): RemoteServerUpdateEntry {
  return {
    environmentId: hostId,
    name,
    phase: 'available',
    currentVersion: snapshot.appVersion,
    targetVersion: offeredOrcaVersion(snapshot),
    progress: null,
    runtimeId: snapshot.runtimeId,
    liveTabCount: 0,
    liveLeafCount: 0,
    support: snapshot.support,
    error: null
  }
}

// A fresh try asks for its own restart; only "Check again" reuses the one already accepted.
export function withoutInstall(entry: RemoteServerUpdateEntry): RemoteServerUpdateEntry {
  const { install: _accepted, ...rest } = entry
  return rest
}

export type HostOrcaRestartImpact =
  | { state: 'loading' }
  | { state: 'ready'; impact: RemoteServerUpdateRestartImpact }
  // The host didn't say; the confirm must not read as "nothing stops".
  | { state: 'unknown' }

/** One computer's Orca update as the phone follows it; kept while the app runs, so Hide never stops it. */
export type HostOrcaUpdate = {
  /** The computer's updater as last read. */
  snapshot: RemoteServerUpdaterSnapshot | null
  cardUpdated?: boolean
  updateNotice?: { version: string; dismissed: boolean }
  /** The update the phone is running or ran, from Download to back online. */
  entry: RemoteServerUpdateEntry | null
  impact: HostOrcaRestartImpact | null
  /** A stage is in flight; a second tap does nothing. */
  busy: boolean
}

export const EMPTY: HostOrcaUpdate = { snapshot: null, entry: null, impact: null, busy: false }
