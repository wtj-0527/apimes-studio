import { expect, it } from 'vitest'
import { decodeRoutes, routePlan } from './peer-route-policy'

it('retains only an established peer when all signaling routes are disabled', () => {
  const onlyPeer = { direct: false, relay: false, p2p: true }
  const offline = {
    active: null,
    probeDirect: false,
    dialRelay: false,
    negotiatePeer: false,
    needsSignaling: true
  }
  expect(routePlan(onlyPeer, 'p2p')).toEqual({
    ...offline,
    active: 'p2p',
    needsSignaling: false
  })
  expect(routePlan(onlyPeer, 'relay')).toEqual(offline)
  expect(routePlan(onlyPeer, null)).toEqual(offline)
  expect(routePlan({ ...onlyPeer, p2p: false }, 'p2p')).toEqual({
    ...offline,
    needsSignaling: false
  })
  const restored = { ...onlyPeer, relay: true }
  expect(routePlan(restored, null).dialRelay).toBe(true)
  expect(routePlan(restored, 'relay').negotiatePeer).toBe(true)
  expect(routePlan({ ...restored, p2p: false }, 'relay').negotiatePeer).toBe(false)
  expect(routePlan({ ...onlyPeer, direct: true }, null).probeDirect).toBe(true)
})

it('defaults to P2P while preserving opt-outs across the consent prompt migration', () => {
  expect(decodeRoutes(null, null)).toEqual({ direct: true, relay: true, p2p: true })
  expect(decodeRoutes(null, 'no').p2p).toBe(false)
  expect(decodeRoutes('{"direct":true,"relay":false,"p2p":false,"consent":true}', null).p2p).toBe(
    false
  )
  expect(decodeRoutes('{"direct":false,"relay":true,"p2p":true,"consent":false}', null)).toEqual({
    direct: false,
    relay: true,
    p2p: true
  })
  expect(() => decodeRoutes('{"p2p":true}', null)).toThrow()
})
