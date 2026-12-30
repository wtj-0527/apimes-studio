// A share offered to this account waits for its Accept: nothing of it is kept or paired before, a
// Decline is kept for good, and a share accepted before Accept existed stays as it was.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sealBotTeamShareOffer } from '#shared/bots/sharing/bot-team-share-seal'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '#shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import { SharedBotHosts } from './shared-bot-hosts'
import type { MineShare } from './shared-bot-pairing'
import type { SharedBotOfferWait, SharedBotsCloud } from './shared-bots-cloud'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

const offered: MineShare = {
  shareId: 'share-1',
  botId: 'bot-1',
  botName: 'Ivy',
  ownerName: 'Jinwoo Hong',
  botPurpose: 'Triages flaky tests and drafts the fix',
  hostOnline: true,
  state: 'needs-accept',
  held: []
}

/** The account's shared hosts in `dir`, over a cloud that lists `offered` and records each call. */
function hosts(
  dir = mkdtempSync(join(tmpdir(), 'shared-bot-accept-')),
  options: {
    now?: () => number
    waited?: () => Promise<void>
    shares?: MineShare[]
    limitedMs?: () => number
    account?: () => string
  } = {}
) {
  const shares = options.shares ?? [offered]
  dirs.push(dir)
  const accepts: string[] = []
  const declines: string[] = []
  // Each share-list read, with the offer it waited for, if any.
  const reads: (SharedBotOfferWait | undefined)[] = []
  const cloud: SharedBotsCloud = {
    mine: async (wait) => {
      reads.push(wait)
      if (wait) {
        await options.waited?.()
      }
      return { ok: true, value: { v: 1, shares } }
    },
    accept: async (shareId) => {
      accepts.push(shareId)
      const retryAfterMs = options.limitedMs?.() ?? 0
      return retryAfterMs > 0
        ? { ok: false, status: 429, error: 'rate_limited', retryAfterMs }
        : { ok: true, value: { status: 'queued' } }
    },
    decline: async (shareId) => {
      declines.push(shareId)
      return { ok: true, value: { status: 'declined' } }
    },
    hold: async () => ({ ok: true, value: { status: 'held' } })
  }
  const service = new SharedBotHosts({
    userDataPath: dir,
    account: options.account ?? (() => 'ada'),
    cloud: () => cloud,
    publish: () => {},
    now: options.now ?? (() => 1_000)
  })
  return { service, accepts, declines, dir, reads }
}

describe('a share accepted while its offer could not arrive', () => {
  it('asks again by itself with the same keys, across a restart, and takes the offer once it comes', async () => {
    let now = 1_000_000
    const shares: MineShare[] = [{ ...offered }]
    const first = hosts(undefined, { now: () => now, shares })
    await first.service.refresh()
    await first.service.accept('share-1')
    const keys = first.service.store.get('share-1')!
    for (const minutes of [6, 16, 31, 61]) {
      now += minutes * 60_000
      await first.service.refresh()
    }
    expect(first.accepts).toHaveLength(5)
    // The hour's wait is under way; opening the agent asks after five minutes.
    now += 6 * 60_000
    await first.service.refresh()
    expect(first.accepts).toHaveLength(5)
    first.service.dialHeldNow(keys.environmentId)
    await first.service.refresh()
    expect(first.accepts).toHaveLength(6)
    first.service.stop()
    await first.service.flushed()

    now += 6 * 60_000
    const again = hosts(first.dir, { now: () => now, shares })
    await again.service.refresh()
    expect(again.accepts).toEqual(['share-1'])
    const hostKey = Buffer.from(nacl.box.keyPair().publicKey).toString('base64')
    const offer = {
      v: 1 as const,
      botId: 'bot-1',
      deviceId: 'device-1',
      hostPublicKeyB64: hostKey,
      relay: {
        v: 1 as const,
        directorUrl: 'https://127.0.0.1:1',
        cellUrl: 'https://127.0.0.1:1',
        assignmentEpoch: 1,
        relayHostId: 'A'.repeat(16),
        inviteToken: 'A'.repeat(43),
        e2eeFraming: 2 as const,
        inviteExpiresAt: now + 600_000
      }
    }
    const sealKey = keys.sealKey.publicKeyB64
    shares[0] = {
      ...offered,
      offers: [
        {
          devicePublicKey: keys.deviceKey.publicKeyB64,
          sealedOffer: sealBotTeamShareOffer(NODE_PAIRED_E2EE_PRIMITIVES, { sealKey, offer })
        }
      ]
    }
    await again.service.refresh()
    again.service.stop()
    expect(again.service.store.get('share-1')).toMatchObject({ deviceKey: keys.deviceKey, offer })
    expect(again.accepts).toEqual(['share-1'])
  })
})

describe('a try the user asks for', () => {
  it('asks past the retry wait, once however often it is clicked', async () => {
    let now = 1_000_000
    const { service, accepts } = hosts(undefined, { now: () => now, shares: [{ ...offered }] })
    await service.refresh()
    await service.accept('share-1')
    await service.refresh()
    const { environmentId } = service.store.get('share-1')!
    now += 1_000
    await service.refresh()
    expect(accepts).toHaveLength(1)

    const clicks = [1, 2, 3].map(() => service.retryNow(environmentId))
    await Promise.resolve()
    expect(service.views()[0]?.retrying).toBe(true)
    expect(await Promise.all(clicks)).toEqual(clicks.map(() => ({ outcome: 'waiting' })))
    expect(accepts).toHaveLength(2)
    expect(service.views()[0]?.retrying).toBeUndefined()
    service.stop()
  })

  it('waits as long as the server asked, then tries again', async () => {
    let now = 1_000_000
    let limitedMs = 0
    const { service, accepts } = hosts(undefined, {
      now: () => now,
      shares: [{ ...offered }],
      limitedMs: () => limitedMs
    })
    await service.refresh()
    await service.accept('share-1')
    await service.refresh()
    const { environmentId } = service.store.get('share-1')!
    limitedMs = 40_000
    expect(await service.retryNow(environmentId)).toEqual({
      outcome: 'limited',
      retryAfterMs: 40_000
    })
    now += 10_000
    expect(await service.retryNow(environmentId)).toEqual({
      outcome: 'limited',
      retryAfterMs: 30_000
    })
    expect(accepts).toHaveLength(2)
    limitedMs = 0
    now += 30_000
    expect(await service.retryNow(environmentId)).toEqual({ outcome: 'waiting' })
    expect(accepts).toHaveLength(3)
    service.stop()
  })

  it('asks once for a second click made after the first one’s request went out', async () => {
    let now = 1_000_000
    let gate = Promise.resolve()
    const { service, accepts, reads } = hosts(undefined, {
      now: () => now,
      shares: [{ ...offered }],
      waited: () => gate
    })
    await service.refresh()
    await service.accept('share-1')
    await service.refresh()
    const { environmentId } = service.store.get('share-1')!
    now += 1_000
    const answered = Promise.withResolvers<void>()
    gate = answered.promise
    const before = reads.length
    const first = service.retryNow(environmentId)
    await vi.waitFor(() => expect(accepts).toHaveLength(2))
    await vi.waitFor(() => expect(reads.length).toBe(before + 2))
    now += 1_000
    const second = service.retryNow(environmentId)
    await new Promise((resolve) => setTimeout(resolve, 5))
    answered.resolve()
    expect(await Promise.all([first, second])).toEqual([
      { outcome: 'waiting' },
      { outcome: 'waiting' }
    ])
    expect({ accepts: accepts.length, reads: reads.length - before }).toEqual({
      accepts: 2,
      reads: 2
    })
    service.stop()
  })

  it('neither pauses the next account nor answers it for the last one', async () => {
    let account = 'ada'
    let limitedMs = 40_000
    const { service, accepts } = hosts(undefined, {
      shares: [{ ...offered }],
      limitedMs: () => limitedMs,
      account: () => account
    })
    await service.refresh()
    await service.accept('share-1')
    await service.refresh()
    const { environmentId } = service.store.get('share-1')!
    expect(await service.retryNow(environmentId)).toMatchObject({ outcome: 'limited' })
    const asked = accepts.length
    account = 'ben'
    limitedMs = 0
    const retry = service.retryNow(environmentId)
    expect(await retry).toEqual({ outcome: 'waiting' })
    expect(accepts.length).toBeGreaterThan(asked)
    const late = service.retryNow(environmentId)
    await Promise.resolve()
    account = 'cy'
    expect(await late).toBeNull()
    service.stop()
  })

  it('says a removed share is gone and never asks for it', async () => {
    const shares = [{ ...offered }]
    const { service, accepts } = hosts(undefined, { shares })
    await service.refresh()
    await service.accept('share-1')
    await service.refresh()
    const { environmentId } = service.store.get('share-1')!
    shares.length = 0
    expect(await service.retryNow(environmentId)).toEqual({ outcome: 'unshared' })
    expect(await service.retryNow(environmentId)).toEqual({ outcome: 'unshared' })
    expect(accepts).toHaveLength(1)
    service.stop()
  })
})

describe('a share offered to this account', () => {
  it('waits for Accept: no accept, no keys kept and not listed as an agent', async () => {
    const { service, accepts } = hosts()
    await service.refresh()
    service.stop()
    expect(accepts).toEqual([])
    expect(service.store.list()).toEqual([])
    expect(service.views()).toEqual([])
    expect(service.state().requests).toEqual([
      {
        shareId: 'share-1',
        botId: 'bot-1',
        botName: 'Ivy',
        ownerName: 'Jinwoo Hong',
        botPurpose: 'Triages flaky tests and drafts the fix'
      }
    ])
  })

  it('pairs on Accept: asks the host with a key it keeps, and lists the agent', async () => {
    const { service, accepts } = hosts()
    await service.refresh()
    expect(await service.accept('share-1')).toBe(true)
    service.stop()
    expect(accepts).toEqual(['share-1'])
    expect(service.store.get('share-1')?.acceptedAt).toBe(1_000)
    expect(service.views().map((view) => view.shareId)).toEqual(['share-1'])
    expect(service.state().requests).toEqual([])
  })

  it('never pairs once declined, tells the cloud, and is not offered again after a restart', async () => {
    const { service, accepts, declines, dir } = hosts()
    await service.refresh()
    expect(await service.decline('share-1')).toBe(true)
    await service.refresh()
    // Still listed (an older cloud never drops it): an Accept now, as from a phone that hasn't synced,
    // keeps and pairs nothing.
    expect(await service.accept('share-1')).toBe(false)
    service.stop()
    await service.flushed()
    expect(declines).toEqual(['share-1'])
    expect(service.state().requests).toEqual([])
    const again = hosts(dir)
    await again.service.refresh()
    expect(await again.service.accept('share-1')).toBe(false)
    again.service.stop()
    expect([...accepts, ...again.accepts]).toEqual([])
    expect(again.service.store.list()).toEqual([])
    expect(again.service.state().requests).toEqual([])
  })
})
