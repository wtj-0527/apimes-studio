import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RelayRouteFile } from './relay-route-state.js'
import { computer, scheduler } from './scheduler.test-support.js'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', async () => Response.json({ ok: true }))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const old = 'a'.repeat(44)
const next = 'b'.repeat(44)
const disable = { disabled: true, revoke_installed: true }

async function paired() {
  const relay = await scheduler()
  const { store } = relay.forwarding
  const host = computer('101')
  const device = { ...host, relayDeviceId: 'phone', owningControlGeneration: 1 }
  const install = async (hash: string, cell: string) => {
    await store.recordDirectAuthorization({ ...device, directAuthId: hash, deadline: Date.now() + 20_000 })
    return store.installCredential({
      ...device, reqId: hash, newResumeTokenHash: hash,
      authorization: { mode: 'authenticated-direct', directAuthId: hash }
    }, cell)
  }
  await install(old, 'hk')
  return { relay, store, host, install, lookup: () => store.lookupResumeHash(host.relayHostId, old) }
}

it.each(['user', 'bulk', 'rotation'])('limits grace after %s', async (reason) => {
  const { host, store, install, lookup } = await paired()
  if (reason === 'user') {
    await store.revoke(host, 'phone')
  } else if (reason === 'bulk') {
    await store.revokeInstalledBy('hk')
  }
  await install(next, 'us')
  expect((await lookup()).outcome === 'resume').toBe(reason === 'rotation')
  vi.setSystemTime(Date.now() + 86_399_999)
  expect((await lookup()).outcome === 'resume').toBe(reason === 'rotation')
  vi.setSystemTime(Date.now() + 1)
  expect((await lookup()).outcome).not.toBe('resume')
})

it('retries a failed disconnect but only retries persistence once disconnected', async () => {
  const { relay, host, lookup } = await paired()
  relay.connected.add(host)
  vi.spyOn(relay.connected, 'delete').mockImplementationOnce(() => {
    throw new Error('disconnect failed')
  })
  relay.switchTo('us', [], 0, disable)
  const write = RelayRouteFile.prototype.write
  const disk = vi.spyOn(RelayRouteFile.prototype, 'write').mockImplementation(function (this: RelayRouteFile, state) {
    if (state.revoked) {
      throw new Error('disk full')
    }
    write.call(this, state)
  })
  await vi.advanceTimersByTimeAsync(7_000)
  expect(relay.connected.size).toBe(0)
  expect((await lookup()).outcome).not.toBe('resume')
  relay.connected.add(host)
  await vi.advanceTimersByTimeAsync(12_000)
  disk.mockRestore()
  await vi.advanceTimersByTimeAsync(4_000)
  expect(relay.connected.has(host)).toBe(true)
  expect(new RelayRouteFile(relay.dir).read().revoked).toMatchObject({ devices: 1, new_devices: 1 })
})

it('retains the result without disconnecting a re-paired computer on a limit edit', async () => {
  const { relay, host, install, lookup } = await paired()
  relay.connected.add(host)
  relay.switchTo('us', [], 0, disable)
  await vi.advanceTimersByTimeAsync(4_000)
  expect(relay.connected.size).toBe(0)
  await install(next, 'us')
  relay.connected.add(host)
  relay.switchTo('us', [], 123, disable)
  await vi.advanceTimersByTimeAsync(4_000)
  expect(relay.connected.has(host)).toBe(true)
  expect(relay.forwarding.route!.status().revoked).toMatchObject({ devices: 1, new_devices: 1 })
  expect((await lookup()).outcome).not.toBe('resume')
})

it('reports zero newly ended pairings when the phone was already revoked', async () => {
  const { relay, store, host } = await paired()
  await store.revoke(host, 'phone')
  relay.switchTo('us', [], 0, disable)
  await vi.advanceTimersByTimeAsync(4_000)
  expect(relay.forwarding.route!.status().revoked).toMatchObject({ devices: 1, new_devices: 0 })
})

it('reports a quarantined review file across restarts', async () => {
  const { dir } = await scheduler()
  writeFileSync(join(dir, 'relay-usage-review.json'), '{')
  const restarted = await scheduler(undefined, dir)
  expect(restarted.forwarding.route!.status()).toMatchObject({ review_unreadable: true })
  expect(new RelayRouteFile(dir).read()).toMatchObject({ review_unreadable: true })
})

it('keeps the original count when the limit changes during revocation', async () => {
  const { relay, store, host } = await paired()
  const original = store.revokeInstalledBy.bind(store)
  vi.spyOn(store, 'revokeInstalledBy').mockImplementationOnce(async (...args) => {
    const result = await original(...args)
    relay.switchTo('us', [], 123, disable)
    return result
  })
  relay.connected.add(host)
  relay.switchTo('us', [], 0, disable)
  await vi.advanceTimersByTimeAsync(4_000)
  expect(relay.connected.size).toBe(0)
  relay.connected.add(host)
  await vi.advanceTimersByTimeAsync(4_000)
  expect(relay.connected.has(host)).toBe(true)
  expect(relay.forwarding.route!.status().revoked).toMatchObject({ new_devices: 1 })
})

it('persists a retried placement before acknowledging it after a failed write', async () => {
  const relay = await scheduler()
  const host = computer('101')
  relay.switchTo('all')
  vi.spyOn(RelayRouteFile.prototype, 'write').mockImplementationOnce(() => {
    throw new Error('disk full')
  })
  await expect(relay.connect(host)).rejects.toThrow('disk full')
  expect((await relay.connect(host)).on).toBe('hk')
  expect(new RelayRouteFile(relay.dir).read().placed).toEqual([host])
})

it('disconnects the original host after a lost commit reply and a replacement credential', async () => {
  const { relay, host, store, install } = await paired()
  const original = store.revokeInstalledBy.bind(store)
  vi.spyOn(store, 'revokeInstalledBy').mockImplementationOnce(async (...args) => {
    await original(...args)
    await install(next, 'us')
    throw new Error('lost commit reply')
  })
  relay.connected.add(host)
  relay.switchTo('us', [], 0, disable)
  await vi.advanceTimersByTimeAsync(7000)
  expect(relay.connected.has(host)).toBe(false)
  expect((await store.lookupResumeHash(host.relayHostId, next)).outcome).toBe('resume')
})
