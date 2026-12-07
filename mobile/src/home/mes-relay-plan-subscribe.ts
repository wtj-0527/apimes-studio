import type { HostOs } from '../platform/host-os'
import type { ConnectionVerdict } from '../transport/connection/connection-health'

// Mes fork layer: the APIMes Studio subscription page, bought on the web with the desktop's APIMes account.
export const APIMES_STUDIO_PLAN_URL = 'https://www.apimes.com/studio-plan'

/**
 * Whether the home row links to the subscription page: only when Relay refused the desktop's account for
 * having no subscription, and only on Android. The iOS app may not point at a purchase outside the App
 * Store (guideline 3.1.3(f), free companion apps), so iOS states the fact and nothing more.
 */
export function showsRelayPlanSubscribeLink(verdict: ConnectionVerdict, os: HostOs): boolean {
  return os === 'android' && 'relay' in verdict && verdict.relay === 'plan-required'
}
