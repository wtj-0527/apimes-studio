import {
  RelayRouteSettingsSchema,
  type RelayRouteSettings,
  type RelayRouteState
} from './relay-route-state.js'

/** The settings as APIMes sends them. */
const SettingsAnswerSchema = RelayRouteSettingsSchema.omit({
  limitBytes: true,
  resetDay: true,
  revokeInstalled: true,
  trafficEpoch: true
}).extend({
  limit_bytes: RelayRouteSettingsSchema.shape.limitBytes,
  reset_day: RelayRouteSettingsSchema.shape.resetDay,
  revoke_installed: RelayRouteSettingsSchema.shape.revokeInstalled,
  traffic_epoch: RelayRouteSettingsSchema.shape.trafficEpoch
})

export function parsePolicy(input: unknown, saved: RelayRouteSettings) {
  const answer = SettingsAnswerSchema.safeParse(
    input && typeof input === 'object'
      ? {
          disabled: saved.disabled,
          revoke_installed: saved.revokeInstalled,
          traffic_epoch: saved.trafficEpoch,
          reset_day: saved.resetDay,
          ...input
        }
      : input
  )
  if (!answer.success) {
    return
  }
  const {
    limit_bytes: limitBytes,
    reset_day: resetDay,
    revoke_installed: revokeInstalled,
    traffic_epoch: trafficEpoch,
    ...given
  } = answer.data
  return { ...given, limitBytes, resetDay, revokeInstalled, trafficEpoch }
}

export function restoreSingleRoute(state: RelayRouteState) {
  if (state.settings.policyRevision !== undefined) {
    if (state.placed.length || state.unsettled.length || state.settings.mode !== 'us') {
      throw new Error('return all fleet assignments to primary before downgrading')
    }
    delete state.settings.policyRevision
    delete state.settings.draining
  }
}

export function routeHealth(
  state: RelayRouteState,
  effective: RelayRouteSettings['mode'],
  healthy: boolean,
  checkedAt: number | null
) {
  const { settings, fallback, revoked } = state
  return {
    revision: settings.revision,
    // APIMes offers to disable the forwarder only to a relay that can.
    can_disable: true,

    traffic_epoch: settings.trafficEpoch,
    ...(revoked?.revision === (state.revocationRevision ?? settings.revision)
      ? {
          revoked: { devices: revoked.devices, invites: revoked.invites, new_devices: revoked.new_devices }
        }
      : {}),
    ...(state.review_unreadable ? { review_unreadable: true } : {}),
    effective,
    healthy,
    checked_at: checkedAt === null ? null : new Date(checkedAt).toISOString(),
    ...(fallback
      ? {
          fallback: {
            revision: fallback.revision,
            reason: fallback.reason,
            at: new Date(fallback.at).toISOString()
          }
        }
      : {})
  }
}
