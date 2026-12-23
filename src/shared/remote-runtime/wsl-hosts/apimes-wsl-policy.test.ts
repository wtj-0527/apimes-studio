import { expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../branding/apimes-fork-mode'

it('keeps both WSL rollouts disabled even with a cached or downloaded opt-in', async () => {
  setApimesUpstreamTestMode(false)
  vi.resetModules()
  try {
    const { wslHostsPolicyAutoMove, wslHostsPolicyBridgeOfflineRollout } =
      await import('./wsl-hosts-policy')
    const policy = {
      version: 1,
      revision: 123,
      wslHosts: 'allow',
      autoMoveStage2Hardened: 100,
      bridgeOffline: true
    } as const
    expect(wslHostsPolicyAutoMove(policy)).toBe(0)
    expect(wslHostsPolicyBridgeOfflineRollout(policy)).toBe(0)
  } finally {
    setApimesUpstreamTestMode(true)
    vi.resetModules()
  }
})
