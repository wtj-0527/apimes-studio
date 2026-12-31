import { broadcastToAllWindows } from '../../host/full-window-broadcast-port'
import {
  APIMES_STUDIO_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  APIMES_STUDIO_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL,
  type OrcaCloudSignInProgress
} from '../../../shared/orca-profiles/orca-profiles'
import {
  getActiveAgentCliPolicy,
  getActiveManagedAuthGate,
  getActiveManagedOfflineGraceExpiryAt,
  getActiveTeamCapabilities,
  onTeamCapabilitiesInvalidated
} from '../../orca-profiles/cloud-auth/active-team-capabilities'
import { onServerClockChange, serverNow } from '../../network/server-clock'

export function broadcastOrcaProfileAuthStatusChanged(): void {
  broadcastToAllWindows(APIMES_STUDIO_PROFILE_AUTH_STATUS_CHANGED_CHANNEL)
}

const MAX_TIMEOUT_MS = 2_147_483_647

export function broadcastTeamPolicyChanges(): () => void {
  const snapshot = (): string => {
    const team = getActiveTeamCapabilities()
    const gate = getActiveManagedAuthGate()
    return JSON.stringify([
      getActiveAgentCliPolicy(),
      team?.teamPolicy,
      team?.flags,
      team?.receivedAt,
      team?.refreshedAtSource,
      gate?.blocked,
      gate?.reason
    ])
  }
  let previous = snapshot()
  let graceTimer: ReturnType<typeof setTimeout> | undefined

  const scheduleGraceExpiryCheck = (): void => {
    clearTimeout(graceTimer)
    graceTimer = undefined
    const expiryAt = getActiveManagedOfflineGraceExpiryAt()
    if (expiryAt === undefined) {
      return
    }
    const delayMs = Math.min(Math.max(expiryAt - serverNow() + 1_000, 1_000), MAX_TIMEOUT_MS)
    graceTimer = setTimeout(() => {
      graceTimer = undefined
      const next = snapshot()
      if (next !== previous) {
        previous = next
        broadcastOrcaProfileAuthStatusChanged()
      }
      scheduleGraceExpiryCheck()
    }, delayMs)
    graceTimer.unref?.()
  }

  const refreshPolicy = (): void => {
    const next = snapshot()
    if (next !== previous) {
      previous = next
      broadcastOrcaProfileAuthStatusChanged()
    }
    scheduleGraceExpiryCheck()
  }
  const stops = [onTeamCapabilitiesInvalidated(refreshPolicy), onServerClockChange(refreshPolicy)]
  scheduleGraceExpiryCheck()
  return () => {
    stops.forEach((stop) => stop())
    clearTimeout(graceTimer)
  }
}

export function broadcastOrcaProfileSignInProgressChanged(
  progress: OrcaCloudSignInProgress | null
): void {
  broadcastToAllWindows(APIMES_STUDIO_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, progress)
}
