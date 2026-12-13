import { afterEach, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'

const resolveRemoteServerReleaseTarget = vi.hoisted(() => vi.fn())
vi.mock('./remote-server-release-policy', () => ({ resolveRemoteServerReleaseTarget }))

import { resolveBuildRemoteServerReleaseTarget } from './remote-server-release-target'

afterEach(() => {
  setApimesUpstreamTestMode(true)
  resolveRemoteServerReleaseTarget.mockReset()
})

const policy = {
  teamPolicy: undefined,
  emergencyFloor: null,
  memberChannel: null,
  getUpdateDelayDays: () => 0
}

// APIMes: a paired server's update check must not fetch Orca's GitHub releases.
it('answers no update in APIMes Studio without resolving Orca releases', async () => {
  setApimesUpstreamTestMode(false)
  await expect(
    resolveBuildRemoteServerReleaseTarget(
      { currentVersion: '2.0.0', hostPlatform: 'linux' },
      {},
      policy
    )
  ).resolves.toEqual({ kind: 'not-available', delayedUpdate: null })
  expect(resolveRemoteServerReleaseTarget).not.toHaveBeenCalled()
})

it('resolves as upstream does in upstream mode', async () => {
  setApimesUpstreamTestMode(true)
  resolveRemoteServerReleaseTarget.mockResolvedValue({ kind: 'disabled' })
  await expect(
    resolveBuildRemoteServerReleaseTarget(
      { currentVersion: '2.0.0', hostPlatform: 'linux' },
      {},
      policy
    )
  ).resolves.toEqual({ kind: 'disabled' })
})
