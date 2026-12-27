import { fixture } from './desktop-relay-session.test-support'
import { once } from 'node:events'
import {
  legacyController,
  selectLan,
  openLegacy,
  abandonedHello
} from './desktop-replacement.test-support'
import { it, expect, afterEach, vi } from 'vitest'
import { authenticate } from './desktop-client'
const cleanup = new Set<() => void | Promise<void>>()
afterEach(async () => {
  for (const stop of Array.from(cleanup).toReversed()) {
    await stop()
  }
  cleanup.clear()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('rebuilds the encrypted relay for an interrupted read without resending the write', async () => {
  const { shared, requests, states } = await fixture(cleanup)
  const call = shared()
  expect(await call('repo.list')).toMatchObject({ ok: true })
  states.length = 0
  expect(await call('repo.list')).toMatchObject({ ok: true, result: 'received' })
  expect(states).toContain('reconnecting')
  expect(states).not.toContain('closed')
  expect(states.at(-1)).toBe('ready')
  await expect(call('repo.remove')).rejects.toMatchObject({ code: 'unavailable' })
  expect(await call('repo.list')).toMatchObject({ ok: true })
  expect(requests).toEqual(['repo.list', 'repo.list', 'repo.list', 'repo.remove', 'repo.list'])
})
it('authenticates a new controller against the pre-resume host protocol', async () => {
  const { shared } = await fixture(cleanup)
  expect(await shared(true)('repo.list')).toMatchObject({ ok: true, result: 'legacy' })
})
it('serves an encrypted request from a pre-resume controller and closes with its relay', async () => {
  const { make, startHost, drop } = await fixture(cleanup)
  const host = startHost()
  const client = make()
  const { signaling, data } = await client.open()
  const negotiate = await openLegacy(client, signaling, true)
  expect(await negotiate({ method: 'addresses', probe: 1 })).toEqual({ addresses: [], probe: 1 })
  expect(await negotiate({ method: 'relay' })).toBe(true)
  const request = await openLegacy(client, data, false)
  expect(await request({ id: 'legacy', method: 'repo.list' })).toMatchObject({
    id: 'legacy',
    ok: true
  })
  expect(host.resumable).toBe(false)
  const closed = once(host.signal, 'abort')
  drop()
  await closed
})

it('accepts a fresh legacy controller in one handshake after only the device lease expires', async () => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
  const { startHost, make, drop } = await fixture(cleanup)
  const host = startHost()
  const first = make(1000)
  await selectLan(first)
  await vi.advanceTimersByTimeAsync(1000)
  expect(first.live()).toBe(false)
  expect(host.live()).toBe(true)
  const closed = once(host['ws']!, 'close')
  drop()
  await closed
  await vi.advanceTimersByTimeAsync(250)
  const next = make()
  const { signaling, data } = await next.open()
  expect(await legacyController(signaling, next.grant.hostPublicKeyB64, host.signal)).toBe(true)
  const request = await openLegacy(next, data, false)
  expect(await request({ id: 'fresh', method: 'repo.list' })).toMatchObject({
    id: 'fresh',
    ok: true
  })
  expect(host.resumable).toBe(false)
})

it('keeps encrypted probes working through duplicate hellos and invalid replacement credentials', async () => {
  const { startHost, make } = await fixture(cleanup)
  const host = startHost()
  const first = make()
  const { signaling, request, hello } = await selectLan(first)
  signaling.send(hello)
  signaling.send(JSON.stringify({ type: 'e2ee_hello', v: 2 }))
  const before = request({ method: 'probe', id: 'before' })
  expect(await Promise.race([before, once(host.signal, 'abort')])).toBe('before:x')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await abandonedHello(signaling, hello)
  expect(await request({ method: 'probe', id: 'during' })).toBe('during:x')
  await vi.advanceTimersByTimeAsync(10000)
  const impostor = { grant: first.grant, api: { sign: () => new Uint8Array(64) } }
  await expect(authenticate(impostor, signaling, [], true)).rejects.toThrow('identity')
  expect(await request({ method: 'probe', id: 'after' })).toBe('after:x')
  expect(host.live()).toBe(true)
})

it('recovers the encrypted response after a committed write loses its relay', async () => {
  const { shared, requests, states } = await fixture(cleanup, true)
  const call = shared()
  expect(await call('repo.list')).toMatchObject({ ok: true })
  states.length = 0
  expect(await call('repo.remove')).toMatchObject({ ok: true, result: 'received' })
  expect(requests).toEqual(['repo.list', 'repo.remove'])
  expect(states).not.toContain('reconnecting')
})

it('holds a request that arrives before the expiry timer and runs it once after renewal', async () => {
  const { shared, requests, hosts, service, drop } = await fixture(cleanup, true)
  service.hostOnlineMs = 20000
  const call = shared()
  expect(await call('repo.list')).toMatchObject({ ok: true })
  const host = hosts[0]!
  const paused = vi.fn(host.onPause)
  host.onPause = paused
  service.hostDown = true
  await host['authorization']!['call']('renew')
  // The clock passes the host's 20 s but not the 30 s ticket. No timer runs.
  const now = performance.now.bind(performance)
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + 20500)
  expect([host.live(), host.online, host.full()]).toEqual([true, false, true])
  const answer = call('repo.write')
  await vi.waitFor(() => expect(paused).toHaveBeenCalledOnce())
  await new Promise((resolve) => setImmediate(resolve))
  expect(host.live()).toBe(true)
  expect(host.online).toBe(false)
  expect(requests).toEqual(['repo.list'])
  clock.mockRestore()
  service.hostDown = false
  await host['authorization']!['call']('renew')
  expect(host.online).toBe(true)
  drop()
  expect(await answer).toMatchObject({ ok: true, result: 'received' })
  expect(requests).toEqual(['repo.list', 'repo.write'])
})

it('finishes a request on a new connection within seconds of a network change', async () => {
  const { shared, requests, states, hosts, devices, strand } = await fixture(cleanup, true)
  const call = shared()
  expect(await call('repo.list')).toMatchObject({ ok: true })
  states.length = 0
  strand()
  // The request gives up after 5s; the heartbeats need 9s to 16s.
  const answer = call('repo.write')
  for (const control of [...hosts, ...devices]) {
    control.probeNetwork()
  }
  expect(await answer).toMatchObject({ ok: true, result: 'received' })
  expect(requests).toEqual(['repo.list', 'repo.write'])
  expect(states).not.toContain('reconnecting')
})
