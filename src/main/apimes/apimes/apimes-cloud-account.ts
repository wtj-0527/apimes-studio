// APIMes fork layer (docs/apimes/FORK.md): keeps the APIMes Studio cloud account (sharing, phone relay)
// following the APIMes sign-in. Signing in to APIMes signs the profile in to the cloud account
// with this device's key; signing out of APIMes signs it out. Existing sign-ins catch up on the
// next status read, at most once per RETRY_MS while it keeps failing.
import { resolveTuiAgentLaunchEnv } from '../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import { apimesBaseUrl, readApimesKey } from '../../../shared/apimes/apimes/apimes-agent-routing'
import { getOrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import type { OrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import type { OrcaProfileAuthState } from '../../../shared/orca-profiles/orca-profiles'
import type { ApimesSettingsStore } from './apimes-routing-settings'

const RETRY_MS = 10 * 60_000

/** What it needs of OrcaAccountService. */
type Account = {
  getAuthStatus(): { state: OrcaProfileAuthState }
  signInWithApimesKey(config: OrcaCloudAuthConfig, apimesKey: string): Promise<unknown>
  signOut(): Promise<unknown>
}

let lastAttemptAt = 0
let inflight: Promise<void> | null = null

/** This device's APIMes key, as the agents launch with it; null when signed out. */
export function currentApimesKey(store: ApimesSettingsStore): string | null {
  return readApimesKey(resolveTuiAgentLaunchEnv('claude', store.getSettings()), apimesBaseUrl())
}

/** Signs the cloud account in with the APIMes key unless it already is. `force` skips the retry
 *  pause (a fresh APIMes sign-in). Never throws: sharing stays unavailable until it works. */
export function linkApimesCloudAccount(
  account: Account | null | undefined,
  apimesKey: string | null,
  options: { force?: boolean; now?: number } = {}
): Promise<void> {
  if (!account || !apimesKey) {
    return Promise.resolve()
  }
  const config = getOrcaCloudAuthConfig()
  if (!config.configured || account.getAuthStatus().state === 'connected') {
    return Promise.resolve()
  }
  const now = options.now ?? Date.now()
  if (inflight) {
    return inflight
  }
  if (!options.force && now - lastAttemptAt < RETRY_MS) {
    return Promise.resolve()
  }
  lastAttemptAt = now
  inflight = account
    .signInWithApimesKey(config.config, apimesKey)
    .then(
      () => undefined,
      () => undefined
    )
    .finally(() => {
      inflight = null
    })
  return inflight
}

/** Signs the cloud account out with APIMes. */
export async function unlinkApimesCloudAccount(account: Account | null | undefined): Promise<void> {
  lastAttemptAt = 0
  if (!account || account.getAuthStatus().state === 'local') {
    return
  }
  await account.signOut().catch(() => undefined)
}

/** Test seam. */
export function resetApimesCloudAccountLinkForTests(): void {
  lastAttemptAt = 0
  inflight = null
}
