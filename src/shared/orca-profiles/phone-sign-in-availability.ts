import { isApimesForkActive } from '../branding/apimes-fork-mode'
import { APIMES_STUDIO_CLOUD_PHONE_SIGN_IN_FLAG } from './orca-cloud-capabilities'
import {
  isOrcaCloudTeamFeatureBlocked,
  APIMES_STUDIO_CLOUD_TEAM_POLICY_FLAGS
} from './orca-cloud-team-policy'
import type { OrcaProfileAuthStatus } from './orca-profiles'

/** UI only: whether phones signed in to this account can open this computer. */
export function canPhonesSignInToOpen(auth: OrcaProfileAuthStatus | null): boolean {
  return (
    !isApimesForkActive() &&
    auth?.state === 'connected' &&
    auth.capabilities?.flags[APIMES_STUDIO_CLOUD_PHONE_SIGN_IN_FLAG] === true &&
    !isOrcaCloudTeamFeatureBlocked(auth, APIMES_STUDIO_CLOUD_TEAM_POLICY_FLAGS.mobileRelay)
  )
}
