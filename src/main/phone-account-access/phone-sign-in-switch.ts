import { isApimesForkActive } from '../../shared/branding/apimes-fork-mode'
// Whether phones signed in to this Orca account may open its computers: Orca Cloud's per-account
// switch, read from the signed-in session. Off, signed out or before the session loads: nothing runs.
import { APIMES_STUDIO_CLOUD_PHONE_SIGN_IN_FLAG } from '../../shared/orca-profiles/orca-cloud-capabilities'
import { isActiveCloudFlagOn } from '../orca-profiles/cloud-auth/active-team-capabilities'

export function phoneSignInOn(): boolean {
  return !isApimesForkActive() && isActiveCloudFlagOn(APIMES_STUDIO_CLOUD_PHONE_SIGN_IN_FLAG)
}
