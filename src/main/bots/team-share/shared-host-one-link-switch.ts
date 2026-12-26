import { APIMES_STUDIO_CLOUD_SHARED_HOST_ONE_LINK_FLAG } from '../../../shared/orca-profiles/orca-cloud-capabilities'
import { unshippedTestSwitchOn } from '../../../shared/app-lifecycle/unshipped-test-switch'
import {
  isActiveCloudFlagOn,
  onTeamCapabilitiesInvalidated
} from '../../orca-profiles/cloud-auth/active-team-capabilities'

export const SHARED_HOST_ONE_LINK_TEST_SWITCH = 'APIMES_STUDIO_TEST_SHARED_HOST_ONE_LINK'

/** Off until Orca Cloud says on: as the owner, take lanes; as the teammate, use them. */
export function sharedHostOneLinkOn(): boolean {
  return (
    isActiveCloudFlagOn(APIMES_STUDIO_CLOUD_SHARED_HOST_ONE_LINK_FLAG) ||
    unshippedTestSwitchOn(SHARED_HOST_ONE_LINK_TEST_SWITCH)
  )
}

/** Calls `listener` when it turns off, live. */
export function onSharedHostOneLinkTurnedOff(listener: () => void): () => void {
  let on = sharedHostOneLinkOn()
  return onTeamCapabilitiesInvalidated(() => {
    const was = on
    on = sharedHostOneLinkOn()
    if (was && !on) {
      listener()
    }
  })
}
