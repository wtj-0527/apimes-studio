import { it, expect, vi } from 'vitest'
import { createDefaultLocalOrcaProfile } from '../../../../shared/orca-profiles/orca-profiles'
import { PeerSocket } from '../../../../shared/apimes/p2p/peer-socket'
import { setP2pDiagnosticsPortLoader } from '../../../apimes/p2p/p2p-diagnostics-port'
import { initializeActiveTeamProfile } from '../../../orca-profiles/cloud-auth/active-team-capabilities'
import { openPeer, signalingOwners, setPeerAccess } from './peer-session'
import type { MobileSocketWiring } from './mobile-socket-wiring'
import { watchPeerPlan } from './peer-plan'

it('keeps peers through unknown or entitled refreshes, closes only peers on confirmed denial and admits again after renewal', async () => {
  vi.useFakeTimers()
  const cloud = { userId: 'a', cloudProfileId: 'c', email: '', linkedAt: 1 }
  const profile = { ...createDefaultLocalOrcaProfile(1), cloud }
  const plan = { trialDays: 7, expiresAt: 20001 }
  const capabilities = { flags: { 'relay.use': true }, refreshedAt: 1, studioPlan: plan }
  initializeActiveTeamProfile(
    '/test',
    profile
  )({ identity: cloud, capabilities, expiresAt: 1, accessToken: '', refreshToken: '' })
  let verdict: boolean | undefined = true
  let offline = false
  const monitor = watchPeerPlan({
    async refreshAuth() {
      if (offline) {
        throw new Error('offline')
      }
      const flags: Record<string, boolean> = { 'relay.daily-limit': true }
      if (verdict !== undefined) {
        flags['relay.use'] = verdict
      }
      return {
        status: 'refreshed',
        activeProfileId: profile.id,
        profiles: [],
        auth: {
          activeProfileId: profile.id,
          state: 'connected',
          persistence: 'encrypted',
          configured: true,
          cloud,
          capabilities: { ...capabilities, flags }
        }
      }
    }
  })
  const socket = () =>
    new PeerSocket({ encode: () => '', decode: () => null, write() {}, dispose() {} })
  const lan = socket()
  lan.receive('ready')
  let peer = socket()
  setP2pDiagnosticsPortLoader(async () => ({
    async open() {
      return { ok: false, reason: 'desktop-unsupported' }
    },
    close() {},
    async session(_, attach) {
      peer = socket()
      attach(peer)
      peer.receive('ready')
      return 'answer'
    }
  }))
  signalingOwners.set('link', {
    attachTransport(transport) {
      transport.onConnectionClose(() => {})
      transport.setClientId(peer, 'phone')
      return () => {}
    }
  } as MobileSocketWiring)
  const dial = () => openPeer('phone', 'link', 'offer')
  try {
    await vi.advanceTimersByTimeAsync(0)
    expect(await dial()).toBe('answer')
    offline = true
    await vi.advanceTimersByTimeAsync(20000)
    expect(peer.readyState).toBe(1)
    offline = false
    verdict = undefined
    await vi.advanceTimersByTimeAsync(5000)
    expect(peer.readyState).toBe(1)
    verdict = true
    monitor.resume()
    await vi.advanceTimersByTimeAsync(0)
    expect(peer.readyState).toBe(1)
    verdict = false
    await vi.advanceTimersByTimeAsync(20000)
    expect(peer.readyState).toBe(3)
    expect(lan.readyState).toBe(1)
    expect(await dial()).toBeNull()
    verdict = true
    monitor.resume()
    await vi.advanceTimersByTimeAsync(0)
    expect(await dial()).toBe('answer')
  } finally {
    monitor.stop()
    peer.close()
    lan.close()
    signalingOwners.delete('link')
    setPeerAccess(true)
    vi.useRealTimers()
  }
})
