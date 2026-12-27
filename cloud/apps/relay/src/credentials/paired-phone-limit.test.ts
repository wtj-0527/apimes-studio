import { describe, expect, it } from 'vitest'
import { hashCredential, RelayCredentialStore, type RelayIdentity } from './credential-store.js'
import { openInMemoryRelayDatabase } from '../database/database.js'

const account = 'user-1'
const hostA: RelayIdentity = { userId: account, relayHostId: 'abcdefghijklmnop' }
const hostB: RelayIdentity = { userId: account, relayHostId: 'qrstuvwxyzabcdef' }

let attempt = 0

// Installs a phone's relay credential the way a desktop does on a direct (same-network) pairing.
async function pair(
  store: RelayCredentialStore,
  identity: RelayIdentity,
  relayDeviceId: string,
  version = 1,
  deadline = 10_000,
  appKey?: string
) {
  const directAuthId = `direct-${++attempt}`
  await store.recordDirectAuthorization({
    ...identity,
    relayDeviceId,
    directAuthId,
    owningControlGeneration: 1,
    deadline
  })
  return await store.installCredential({
    ...identity,
    relayDeviceId,
    reqId: `req-${attempt}`,
    newResumeTokenHash: hashCredential(`resume-${relayDeviceId}-${version}`),
    owningControlGeneration: 1,
    authorization: { mode: 'authenticated-direct', directAuthId },
    ...(appKey ? { appKey } : {})
  })
}

describe('paired-phone limit per account (APIMes Studio subscription)', () => {
  it('refuses a new phone past the limit across the account’s desktops, and a revoke frees a place', async () => {
    const database = await openInMemoryRelayDatabase()
    const store = new RelayCredentialStore(database, () => 100)
    let limit = 2
    store.setPairedPhoneLimit(() => limit)
    await pair(store, hostA, 'phone-1')
    await pair(store, hostB, 'phone-2')
    await expect(pair(store, hostA, 'phone-3')).rejects.toMatchObject({ code: 'paired_phone_limit' })
    // Phones already paired keep their credential, including when the limit is lowered below them.
    limit = 1
    expect((await pair(store, hostA, 'phone-1', 2)).currentVersion).toBe(2)
    limit = 2
    await store.revoke(hostB, 'phone-2')
    await pair(store, hostA, 'phone-3')
    // The revoked phone counts as new again when it pairs back.
    await expect(pair(store, hostB, 'phone-2', 2)).rejects.toMatchObject({ code: 'paired_phone_limit' })
    // Another account is not affected.
    await pair(store, { userId: 'user-2', relayHostId: 'abcdefghijklmnop' }, 'phone-9')
    await database.close()
  })

  it('stops counting a phone whose credential has expired, and has no limit until one is set', async () => {
    const database = await openInMemoryRelayDatabase()
    let now = 100
    const store = new RelayCredentialStore(database, () => now)
    await pair(store, hostA, 'phone-1')
    await pair(store, hostA, 'phone-2')
    store.setPairedPhoneLimit(() => 2)
    await expect(pair(store, hostA, 'phone-3')).rejects.toMatchObject({ code: 'paired_phone_limit' })
    now += 31 * 24 * 60 * 60 * 1000
    await pair(store, hostA, 'phone-3', 1, now + 10_000)
    await database.close()
  })

  it('lets a phone pairing the same desktop again replace its earlier pairing', async () => {
    const database = await openInMemoryRelayDatabase()
    const store = new RelayCredentialStore(database, () => 100)
    store.setPairedPhoneLimit(() => 2)
    await pair(store, hostA, 'phone-1', 1, 10_000, 'key-a')
    // The phone gave up on its first pairing and retried: same app key, new device.
    await pair(store, hostA, 'phone-1-retry', 1, 10_000, 'key-a')
    await pair(store, hostA, 'phone-2', 1, 10_000, 'key-b')
    // Only two live phones: the retry replaced the first pairing.
    await expect(pair(store, hostA, 'phone-3', 1, 10_000, 'key-c')).rejects.toMatchObject({
      code: 'paired_phone_limit'
    })
    expect(await store.resolveResume(hostA.relayHostId, 'resume-phone-1-1')).toBeNull()
    // The same phone on another desktop of the account is a separate pairing, and keeps counting.
    await expect(pair(store, hostB, 'phone-1-b', 1, 10_000, 'key-a')).rejects.toMatchObject({
      code: 'paired_phone_limit'
    })
    // Phones without an app key are never merged.
    await store.revoke(hostA, 'phone-2')
    await pair(store, hostA, 'phone-4')
    await expect(pair(store, hostA, 'phone-5')).rejects.toMatchObject({ code: 'paired_phone_limit' })
    await database.close()
  })

  it('frees the review desktop from the limit, and its phones take no place', async () => {
    const database = await openInMemoryRelayDatabase()
    const store = new RelayCredentialStore(database, () => 100)
    store.setPairedPhoneLimit(() => ({ max: 1, exemptHosts: new Set([hostB.relayHostId]) }))
    await pair(store, hostB, 'reviewer-1')
    await pair(store, hostB, 'reviewer-2')
    await pair(store, hostB, 'reviewer-3')
    await pair(store, hostA, 'phone-1')
    await expect(pair(store, hostA, 'phone-2')).rejects.toMatchObject({ code: 'paired_phone_limit' })
    await database.close()
  })

  it('counts declared share devices apart, and never turns a paired phone into one', async () => {
    const database = await openInMemoryRelayDatabase()
    const store = new RelayCredentialStore(database, () => 100)
    store.setPairedPhoneLimit(() => ({ max: 1, maxShareDevices: 2 }))
    await store.declareShareDevice(hostA, 'share-1')
    await store.declareShareDevice(hostA, 'share-2')
    // One teammate's phone on two shared bots: neither row replaces the other.
    await pair(store, hostA, 'share-1', 1, 10_000, 'teammate')
    await pair(store, hostA, 'share-2', 1, 10_000, 'teammate')
    expect(await store.resolveResume(hostA.relayHostId, 'resume-share-1-1')).not.toBeNull()
    await pair(store, hostA, 'phone-1')
    await expect(pair(store, hostA, 'phone-2')).rejects.toMatchObject({ code: 'paired_phone_limit' })
    await expect(store.declareShareDevice(hostA, 'phone-1')).rejects.toMatchObject({
      code: 'device_already_paired'
    })
    expect(await store.isShareDevice(hostA, 'phone-1')).toBe(false)
    expect(await store.isShareDevice(hostB, 'share-1')).toBe(false)
    await expect(store.declareShareDevice(hostB, 'share-3')).rejects.toMatchObject({
      code: 'share_device_limit'
    })
    await store.declareShareDevice(hostA, 'share-1')
    // A revoked share device is nothing special any more.
    await store.revoke(hostA, 'share-1')
    expect(await store.resolveResume(hostA.relayHostId, 'resume-share-1-1')).toBeNull()
    await expect(pair(store, hostA, 'share-1', 2)).rejects.toMatchObject({
      code: 'paired_phone_limit'
    })
    await store.declareShareDevice(hostB, 'share-3')
    await database.close()
  })

  it('pairs, counts and revokes phones on a database without the share table, then picks it up', async () => {
    const database = await openInMemoryRelayDatabase()
    const [created] = await database.query(
      `SELECT sql FROM sqlite_master WHERE name = 'relay_share_devices'`
    )
    await database.query('DROP TABLE relay_share_devices')
    const store = new RelayCredentialStore(database, () => 100)
    store.setPairedPhoneLimit(() => 1)
    await pair(store, hostA, 'phone-1', 1, 10_000, 'key-a')
    await pair(store, hostA, 'phone-1-retry', 1, 10_000, 'key-a')
    await expect(pair(store, hostA, 'phone-2')).rejects.toMatchObject({ code: 'paired_phone_limit' })
    await store.revoke(hostA, 'phone-1-retry')
    await pair(store, hostA, 'phone-2')
    expect(await store.takesShareDevices()).toBe(false)
    expect(await store.isShareDevice(hostA, 'phone-2')).toBe(false)
    await expect(store.declareShareDevice(hostA, 'share-1')).rejects.toMatchObject({
      code: 'share_devices_unavailable'
    })
    // The director creates it while this cell runs.
    await database.query(String(created?.sql))
    await store.declareShareDevice(hostA, 'share-1')
    await pair(store, hostA, 'share-1')
    await database.close()
  })
})
