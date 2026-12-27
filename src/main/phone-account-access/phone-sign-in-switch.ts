// Whether phones signed in to this account may open its computers: the cloud's per-account
// switch, read from the signed-in session. Off, signed out or before the session loads: nothing runs.
import { APIMES_STUDIO_CLOUD_PHONE_SIGN_IN_FLAG } from '../../shared/orca-profiles/orca-cloud-capabilities'
import { isActiveCloudFlagOn } from '../orca-profiles/cloud-auth/active-team-capabilities'

export function phoneSignInOn(): boolean {
  return isActiveCloudFlagOn(APIMES_STUDIO_CLOUD_PHONE_SIGN_IN_FLAG)
}
