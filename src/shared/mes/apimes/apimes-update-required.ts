// Mes fork layer: APIMes can require this install to update before it keeps working (admin page
// 「Studio App」 > 版本策略): below the minimum version for its channel, or an unofficial build when
// the policy blocks those. The heartbeat answer carries `update_required`, and APIMes refuses the
// device key (HTTP 426 studio_update_required) until the install updates.

export type ApimesUpdateRequired = {
  /** 'min_version' or 'unofficial'; unknown reasons from newer servers read as an update. */
  reason: string
  /** The lowest accepted version; empty when the reason is not the version. */
  minVersion: string
}

export const APIMES_UPDATE_REQUIRED_CHANNEL = 'mesApimes:updateRequired'

/** Reads `update_required` from a heartbeat answer; null when the install may keep running. */
export function parseUpdateRequired(body: unknown): ApimesUpdateRequired | null {
  if (typeof body !== 'object' || body === null || !('update_required' in body)) {
    return null
  }
  const value = body.update_required
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const reason = 'reason' in value && typeof value.reason === 'string' ? value.reason.trim() : ''
  const minVersion =
    'min_version' in value && typeof value.min_version === 'string' ? value.min_version.trim() : ''
  if (!reason) {
    return null
  }
  return { reason: reason.slice(0, 64), minVersion: minVersion.slice(0, 64) }
}

export function sameUpdateRequired(
  a: ApimesUpdateRequired | null,
  b: ApimesUpdateRequired | null
): boolean {
  return (
    a === b || (a !== null && b !== null && a.reason === b.reason && a.minVersion === b.minVersion)
  )
}

/** Public version policy (no sign-in): the phone apps compare their version on launch. */
export const APIMES_APP_POLICY_URL = 'https://www.apimes.com/api/v1/studio-cloud/v1/app/policy'
