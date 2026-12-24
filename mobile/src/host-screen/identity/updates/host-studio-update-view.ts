import type { UpdateDownload } from '../../../../../src/shared/updater/update-status-types'
// APIMes fork layer: what Edit computer's APIMes Studio section shows for the computer's own
// update, derived from its status gates and the phone's followed update. One state at a time, so
// the section never offers a step the computer would refuse.
import {
  REMOTE_SERVER_UPDATE_CAPABILITY,
  REMOTE_SERVER_UPDATE_MOBILE_CAPABILITY
} from '../../../../../src/shared/remote-runtime/host-catalog/remote-server-update'
import type { HostOrcaRestartImpact, HostOrcaUpdate } from './host-orca-update'
import type { HostStudioUpdateCheck } from './host-studio-update-check'

/** Why the phone can't update this computer; each has its own line, never an error. */
export type HostStudioUpdateBlock =
  /** Its APIMes Studio predates phone updates, or its status didn't say. */
  | 'host-too-old'
  /** A development build run from source. */
  | 'unpackaged-build'
  /** Its updater failed to start or has no feed. */
  | 'updater-unavailable'
  /** A package or service manager owns the install, or a headless server without a supervisor. */
  | 'manual'
  /** An administrator or team policy turned updates off. */
  | 'policy'

/** The computer's remoteUpdateSupport as its status or updater reports it; a newer host's words read as unknown. */
export type HostStudioUpdateSupport = { installMode: string; automatic: boolean; reason: string }

export type HostStudioUpdateView =
  | { kind: 'unsupported'; block: HostStudioUpdateBlock }
  | { kind: 'offline' }
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | { kind: 'available'; version: string; notes: string | null }
  | { kind: 'downloading'; version: string | null; percent: number; download?: UpdateDownload }
  | { kind: 'downloaded'; version: string }
  | { kind: 'restarting'; version: string | null }
  | { kind: 'updated'; version: string }
  | { kind: 'failed'; error: string; during: 'check' | 'update' }

export function hostStudioUpdateBlock(
  capabilities: readonly string[],
  support: HostStudioUpdateSupport | undefined
): HostStudioUpdateBlock | null {
  if (
    !support ||
    !capabilities.includes(REMOTE_SERVER_UPDATE_MOBILE_CAPABILITY) ||
    !capabilities.includes(REMOTE_SERVER_UPDATE_CAPABILITY)
  ) {
    return 'host-too-old'
  }
  if (support.automatic) {
    return null
  }
  switch (support.reason) {
    case 'unpackaged-build':
      return 'unpackaged-build'
    case 'manual-service-update-required':
      return 'manual'
    case 'updates-disabled-by-policy':
    case 'disabled-by-host-policy':
      return 'policy'
    case 'pinned-update-unsupported':
      return 'host-too-old'
    default:
      return support.installMode === 'interactive' ? 'updater-unavailable' : 'manual'
  }
}

export function hostStudioUpdateView(input: {
  capabilities: readonly string[]
  support: HostStudioUpdateSupport | undefined
  online: boolean
  update: HostOrcaUpdate
  check: HostStudioUpdateCheck | null
}): HostStudioUpdateView {
  const { entry, snapshot } = input.update
  const { check } = input
  // A restart drops the connection on purpose; it, and what it reached, outrank being offline.
  if (entry?.phase === 'restarting') {
    return { kind: 'restarting', version: entry.targetVersion }
  }
  if (entry?.phase === 'updated') {
    return { kind: 'updated', version: entry.currentVersion ?? entry.targetVersion ?? '' }
  }
  const block = hostStudioUpdateBlock(input.capabilities, snapshot?.support ?? input.support)
  if (block) {
    return { kind: 'unsupported', block }
  }
  if (!input.online) {
    return { kind: 'offline' }
  }
  const phase = entry?.phase
  if (entry && (phase === 'checking-update' || phase === 'downloading')) {
    return {
      kind: 'downloading',
      version: entry.targetVersion,
      download: entry.download,
      percent: Math.max(0, Math.min(100, Math.round(entry.progress ?? 0)))
    }
  }
  if (entry && phase === 'downloaded') {
    return entry.targetVersion
      ? { kind: 'downloaded', version: entry.targetVersion }
      : { kind: 'idle' }
  }
  if (entry && phase === 'failed') {
    return { kind: 'failed', error: entry.error ?? '', during: 'update' }
  }
  if (phase === 'current') {
    return { kind: 'current' }
  }
  if (check?.state === 'checking') {
    return { kind: 'checking' }
  }
  if (check?.state === 'failed') {
    return { kind: 'failed', error: check.error, during: 'check' }
  }
  const status = snapshot?.status
  if (!status) {
    return { kind: 'idle' }
  }
  switch (status.state) {
    case 'checking':
      return { kind: 'checking' }
    case 'available':
      return {
        kind: 'available',
        version: status.version,
        notes: status.changelog?.release.description.trim() || null
      }
    case 'downloading':
      return {
        kind: 'downloading',
        version: status.version,
        download: status,
        percent: Math.max(0, Math.min(100, Math.round(status.percent)))
      }
    case 'downloaded':
      return { kind: 'downloaded', version: status.version }
    case 'not-available':
      // Only a check this visit says "up to date"; an old answer may predate a newer release.
      return check?.state === 'done' ? { kind: 'current' } : { kind: 'idle' }
    case 'error':
      return check?.state === 'done'
        ? { kind: 'failed', error: status.message, during: 'check' }
        : { kind: 'idle' }
    case 'idle':
      return { kind: 'idle' }
  }
}

/** Restart and install stays off until the confirm can name what stops; never confirms blind. */
export function hostStudioRestartConfirmReady(
  view: HostStudioUpdateView,
  impact: HostOrcaRestartImpact | null,
  busy: boolean
): boolean {
  return view.kind === 'downloaded' && !busy && impact !== null && impact.state !== 'loading'
}

/** Sessions and terminals a restart ends, for the confirm's one line. */
export function hostStudioRestartCounts(impact: HostOrcaRestartImpact | null): {
  sessions: number
  terminals: number
} | null {
  if (impact?.state !== 'ready') {
    return null
  }
  return {
    sessions: impact.impact.chats.length,
    terminals: impact.impact.terminalPtyIds.length + (impact.impact.plainSshTerminals?.length ?? 0)
  }
}
