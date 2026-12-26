import { CandidateCooldown } from './desktop-candidate'
import { it, expect } from 'vitest'
import {
  confirmDirect,
  dialFailure,
  failedPeers,
  chooseRoute,
  discoverRoutes,
  describeRoutes,
  supportsResume,
  readPreferences,
  routePlan,
  RouteChanges
} from './desktop-routes'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'

const all = { direct: true, peer: true, relay: true }
const signal = new AbortController().signal
const unavailable = async () => null
it('only attempts permitted transports, in priority order, including when every attempt fails', async () => {
  const expected = [
    [],
    ['direct'],
    ['peer'],
    ['direct', 'peer'],
    ['relay'],
    ['direct', 'relay'],
    ['peer', 'relay'],
    ['direct', 'peer', 'relay']
  ]
  for (const [mask, routes] of expected.entries()) {
    const plan = routePlan({ direct: !!(mask & 1), peer: !!(mask & 2), relay: !!(mask & 4) }, false)
    const tried: DesktopRoute[] = []
    const attempt = async (route: DesktopRoute) => {
      tried.push(route)
      return null
    }
    await expect(
      chooseRoute(
        plan,
        {
          direct: () => attempt('direct'),
          peer: () => attempt('peer'),
          relay: () => attempt('relay')
        },
        signal
      )
    ).rejects.toThrow('no allowed route')
    expect(tried).toEqual(routes)
  }
})
it('defaults only missing preferences to enabled and rejects damaged stored settings', () => {
  expect(readPreferences(undefined)).toEqual(all)
  expect(routePlan(readPreferences({ ...all, relay: 'false' }), false)).toEqual([])
  expect(routePlan(readPreferences(null), false)).toEqual([])
})
it('accepts a legacy 0.0.4 address list without assuming speed test support', () => {
  expect(discoverRoutes(['ws://192.168.1.2:8090'])).toEqual({
    addresses: ['ws://192.168.1.2:8090'],
    supportsProbe: false
  })
})
it('keeps relay until one manual retry, bypasses cooldown once and falls back if punching fails', async () => {
  const changes = new RouteChanges()
  const relay = { direct: false, peer: false, relay: true }
  const enabled = { ...relay, peer: true }
  expect(changes.update('a', 'relay', relay, enabled)).toBe(false)
  expect(changes.reconnect('a')).toBe(true)
  expect(changes.reconnect('a')).toBe(false)
  failedPeers.set('a', performance.now() + 30000)
  const plan = changes.plan('a', enabled)
  expect(plan).toEqual(['peer', 'relay'])
  const result = await chooseRoute(
    plan,
    { direct: unavailable, peer: unavailable, relay: async () => 1 },
    signal
  )
  expect(result.route).toBe('relay')
  expect(changes.offered('a')).toBe(false)
  expect(changes.plan('a', enabled)).toEqual(['relay'])
  changes.connected('a', 'relay', enabled)
  expect(changes.offered('a')).toBe(true)
  expect(routePlan({ ...enabled, relay: false }, true)).toEqual(['peer'])
  failedPeers.delete('a')
  expect(changes.update('a', 'relay', enabled, { ...enabled, relay: false })).toBe(true)
  expect(routePlan({ ...enabled, relay: false }, false)).toEqual(['peer'])
})

it('new controller accepts legacy hosts without negotiating resume', () => {
  for (const reply of [[], { addresses: [], probe: 1 }]) {
    expect(discoverRoutes(reply).addresses).toEqual([])
    expect(supportsResume(reply)).toBe(false)
  }
})
it('new host preserves both legacy controller reply shapes', () => {
  expect(describeRoutes([], {})).toEqual([])
  expect(JSON.stringify(describeRoutes([], { probe: 1 }))).toBe('{"addresses":[],"probe":1}')
  expect(supportsResume(describeRoutes([], { probe: 1, resume: 1 }))).toBe(true)
})

it('keeps LAN first when the signaling confirmation fails after data authentication', async () => {
  const changes = new RouteChanges()
  const control = {
    stage: 'direct_handshake',
    directResult: (ok: boolean) => changes.directResult('lan', ok)
  }
  changes.directResult('lan', false)
  const timeout = new Error('timeout')
  await expect(
    confirmDirect(control, async () => {
      throw timeout
    })
  ).rejects.toBe(timeout)
  expect(dialFailure(control.stage, timeout)).toBe('signaling_timeout')
  await expect(confirmDirect(control, async () => false)).rejects.toThrow('signal')
  expect(dialFailure(control.stage, new Error('signal'))).toBe('signaling_failed')
  changes.directResult('lan', false)
  expect(changes.plan('lan', all)).toEqual(['direct', 'peer', 'relay'])
})
it('never downgrades a healthy peer while a higher priority candidate is cooling', () => {
  const cooldown = new CandidateCooldown()
  cooldown.fail('direct')
  cooldown.fail('direct')
  expect(cooldown.routes(['direct', 'peer', 'relay'], 'peer', true)).toEqual([])
  expect(cooldown.routes(['direct', 'peer', 'relay'], 'peer', false)).toEqual(['relay'])
  expect(cooldown.routes(['direct'], undefined, false)).toEqual(['direct'])
  cooldown.reset('direct')
  expect(cooldown.routes(['direct', 'peer', 'relay'], 'peer', true)).toEqual(['direct'])
})
