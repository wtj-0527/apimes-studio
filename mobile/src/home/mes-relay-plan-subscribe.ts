import type { HostOs } from '../platform/host-os'
import type { ConnectionVerdict } from '../transport/connection/connection-health'
import { isStoreDistribution } from '../mes/store-distribution'

// Mes fork layer: the APIMes Studio subscription page, bought on the web with the desktop's APIMes account.
export const APIMES_STUDIO_PLAN_URL = 'https://www.apimes.com/studio-plan'

/**
 * Whether the home row links to the subscription page: only when Relay refused the desktop's account for
 * having no subscription, and only in the sideloaded Android APK. Store builds (iOS, Google Play) may not
 * point at a purchase outside the store (App Store 3.1.1 / 3.1.3, Play Payments policy).
 */
export function showsRelayPlanSubscribeLink(verdict: ConnectionVerdict, os: HostOs): boolean {
  return (
    os === 'android' &&
    !isStoreDistribution() &&
    'relay' in verdict &&
    verdict.relay === 'plan-required'
  )
}
