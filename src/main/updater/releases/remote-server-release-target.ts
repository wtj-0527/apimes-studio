// APIMes fork layer: a paired server is never offered a target from Orca's releases (APIMes Studio has
// no remote-server release feed yet), so its update check answers "no update" without a request.
import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import { resolveRemoteServerReleaseTarget } from './remote-server-release-policy'

export const resolveBuildRemoteServerReleaseTarget: typeof resolveRemoteServerReleaseTarget = (
  ...args
) =>
  isApimesForkActive()
    ? Promise.resolve({ kind: 'not-available', delayedUpdate: null })
    : resolveRemoteServerReleaseTarget(...args)
