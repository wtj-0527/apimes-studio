import { useAppStore } from '@/store'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import type { ConnectCurrentOrcaProfileResult } from '#shared/orca-profiles/orca-profiles'
import { isApimesForkActive } from '#shared/branding/apimes-fork-mode'
import { openApimesSignInSettings } from './open-apimes-sign-in-settings'

/** Signs in where one sign-in covers both the agents and the account: a browser sign-in alone would
 *  leave the agents without the key that signing out took away. */
export async function signInToAccount(): Promise<ConnectCurrentOrcaProfileResult | null> {
  if (isApimesForkActive() && !isWebClientLocation()) {
    const status = await window.api.apimes.getStatus().catch(() => null)
    if (status?.connected === false) {
      openApimesSignInSettings()
      return null
    }
  }
  return useAppStore.getState().connectCurrentOrcaProfile()
}
