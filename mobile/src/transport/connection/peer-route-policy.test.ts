import { expect, it } from 'vitest'
import { routePlan } from './peer-route-policy'

it('retains only an established peer when all signaling routes are disabled', () => {
  const onlyPeer = { direct: false, relay: false, p2p: true }
  const offline = {
    active: null,
    probeDirect: false,
    dialRelay: false,
    negotiatePeer: false,
    needsSignaling: true
  }
  expect(routePlan(onlyPeer, 'p2p', true)).toEqual({
    ...offline,
    active: 'p2p',
    needsSignaling: false
  })
  expect(routePlan(onlyPeer, 'relay', true)).toEqual(offline)
  expect(routePlan(onlyPeer, null, true)).toEqual(offline)
  expect(routePlan(onlyPeer, 'p2p', false)).toEqual({ ...offline, needsSignaling: false })
  const restored = { ...onlyPeer, relay: true }
  expect(routePlan(restored, null, true).dialRelay).toBe(true)
  expect(routePlan(restored, 'relay', true).negotiatePeer).toBe(true)
  expect(routePlan(restored, 'relay', false).negotiatePeer).toBe(false)
  expect(routePlan({ ...onlyPeer, direct: true }, null, true).probeDirect).toBe(true)
})
