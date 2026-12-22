import { it, expect, vi } from 'vitest'
import { createDefaultLocalOrcaProfile } from '../../../../shared/orca-profiles/orca-profiles'
import { PeerSocket } from '../../../../shared/apimes/p2p/peer-socket'
import { setP2pDiagnosticsPortLoader } from '../../../apimes/p2p/p2p-diagnostics-port'
import {
  initializeActiveTeamProfile,
  observeActiveTeamSession
} from '../../../orca-profiles/cloud-auth/active-team-capabilities'
import { peerAccessSignal, openPeer, signalingOwners, setPeerAccess } from './peer-session'
import { watchPeerPlan } from './peer-plan'

it('keeps peers through unknown or entitled refreshes, closes only peers on confirmed denial and admits again after renewal', async () => {
  vi.useFakeTimers()
  const cloud = { userId: 'a', cloudProfileId: 'c', email: '', linkedAt: 1 }
  const profile = { ...createDefaultLocalOrcaProfile(1), cloud }
  const plan = { trialDays: 7, expiresAt: 3600001 }
  const capabilities = { flags: { 'relay.use': true }, refreshedAt: 1, studioPlan: plan }
  const session = { identity: cloud, capabilities, expiresAt: 1, accessToken: '', refreshToken: '' }
  initializeActiveTeamProfile('/test', profile)(session)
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
  })
  const dial = () => openPeer('phone', 'link', 'offer')
  try {
    await vi.advanceTimersByTimeAsync(0)
    expect(await dial()).toBe('answer')
    const download = peerAccessSignal()
    await vi.advanceTimersByTimeAsync(600000)
    observeActiveTeamSession('/test', profile.id, {
      ...session,
      capabilities: { flags: { 'relay.use': true }, refreshedAt: 600001 }
    })
    await vi.advanceTimersByTimeAsync(2999999)
    expect(peer.readyState).toBe(1)
    offline = true
    await vi.advanceTimersByTimeAsync(1)
    expect(peer.readyState).toBe(1)
    offline = false
    verdict = undefined
    await vi.advanceTimersByTimeAsync(5000)
    expect(peer.readyState).toBe(1)
    verdict = false
    await vi.advanceTimersByTimeAsync(10000)
    expect(download.aborted).toBe(true)
    expect(peerAccessSignal().aborted).toBe(true)
    expect(peer.readyState).toBe(3)
    expect(lan.readyState).toBe(1)
    expect(await dial()).toBeNull()
    verdict = true
    monitor.resume()
    await vi.advanceTimersByTimeAsync(0)
    expect(await dial()).toBe('answer')
    expect(peerAccessSignal().aborted).toBe(false)
    expect(download.aborted).toBe(true)
  } finally {
    monitor.stop()
    peer.close()
    lan.close()
    signalingOwners.delete('link')
    setPeerAccess(true)
    vi.useRealTimers()
  }
})
