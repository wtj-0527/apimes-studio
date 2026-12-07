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
  deadline = 10_000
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
    authorization: { mode: 'authenticated-direct', directAuthId }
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
})
