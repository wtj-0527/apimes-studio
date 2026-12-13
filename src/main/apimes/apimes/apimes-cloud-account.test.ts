import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import type { OrcaProfileAuthState } from '../../../shared/orca-profiles/orca-profiles'
import {
  linkApimesCloudAccount,
  resetApimesCloudAccountLinkForTests,
  unlinkApimesCloudAccount
} from './apimes-cloud-account'

function account(state: OrcaProfileAuthState = 'local') {
  return {
    getAuthStatus: vi.fn(() => ({ state })),
    signInWithApimesKey: vi.fn(async (): Promise<unknown> => ({ status: 'connected' })),
    signOut: vi.fn(async () => ({ status: 'signed-out' }))
  }
}

describe('the cloud account follows the APIMes sign-in', () => {
  beforeEach(() => {
    setApimesUpstreamTestMode(false)
    installFakeAppEnvironment({ isPackaged: () => true })
    resetApimesCloudAccountLinkForTests()
  })
  afterEach(() => {
    setApimesUpstreamTestMode(true)
    installFakeAppEnvironment()
  })

  it('signs in with the device key against the APIMes cloud', async () => {
    const a = account()
    await linkApimesCloudAccount(a, 'sk-device', { force: true, now: 1 })
    expect(a.signInWithApimesKey).toHaveBeenCalledWith(
      expect.objectContaining({ apiBaseUrl: 'https://cloud.apimes.com' }),
      'sk-device'
    )
  })

  it('does nothing when already signed in or signed out of APIMes', async () => {
    const connected = account('connected')
    await linkApimesCloudAccount(connected, 'sk-device', { force: true })
    expect(connected.signInWithApimesKey).not.toHaveBeenCalled()
    const a = account()
    await linkApimesCloudAccount(a, null, { force: true })
    expect(a.signInWithApimesKey).not.toHaveBeenCalled()
  })

  it('retries a failed catch-up only after a pause, unless forced', async () => {
    const a = account()
    a.signInWithApimesKey.mockRejectedValue(new Error('offline'))
    await linkApimesCloudAccount(a, 'sk', { now: 1_000_000 })
    await linkApimesCloudAccount(a, 'sk', { now: 1_000_000 + 60_000 })
    expect(a.signInWithApimesKey).toHaveBeenCalledTimes(1)
    await linkApimesCloudAccount(a, 'sk', { now: 1_000_000 + 11 * 60_000 })
    expect(a.signInWithApimesKey).toHaveBeenCalledTimes(2)
    await linkApimesCloudAccount(a, 'sk', { force: true, now: 1_000_000 + 11 * 60_000 })
    expect(a.signInWithApimesKey).toHaveBeenCalledTimes(3)
  })

  it('signs the cloud account out with APIMes', async () => {
    const a = account('connected')
    await unlinkApimesCloudAccount(a)
    expect(a.signOut).toHaveBeenCalledTimes(1)
    const local = account('local')
    await unlinkApimesCloudAccount(local)
    expect(local.signOut).not.toHaveBeenCalled()
  })
})
