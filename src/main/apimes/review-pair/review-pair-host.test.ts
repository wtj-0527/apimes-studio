import { describe, expect, it } from 'vitest'
import {
  HANDED_OUT_GRACE_MS,
  parseHostAnswer,
  parseReviewPairHostState,
  reviewPairHostToken,
  startReviewPairHost,
  type ReviewOfferStatus,
  type ReviewPairHostState
} from './review-pair-host'

type Sent = {
  offers: { device_id: string; pairing_url: string; expires_at: string }[]
  paired_devices: number
  applied_revoke_generation: number
  withdraw_device_ids: string[]
}

function harness(options: { answers: ((sent: Sent) => { status: number; body: unknown })[] }) {
  let now = 1_000_000
  let minted = 0
  const statuses = new Map<string, ReviewOfferStatus>()
  const sent: Sent[] = []
  const revoked: string[] = []
  let saved: ReviewPairHostState | null = null
  let pending: (() => void) | null = null
  const answers = [...options.answers]
  const stop = startReviewPairHost({
    token: 'aprh_test',
    version: '0.0.1',
    baseUrl: () => 'https://apimes.test',
    now: () => now,
    mintOffer: async () => {
      minted += 1
      const deviceId = `device-${minted}`
      statuses.set(deviceId, 'pending')
      return {
        deviceId,
        pairingUrl: `apimes-studio://pair?code=${minted}`,
        expiresAt: now + 600_000
      }
    },
    offerStatus: (id) => statuses.get(id) ?? 'gone',
    revoke: async (id) => {
      revoked.push(id)
      statuses.set(id, 'gone')
    },
    post: async (url, body, headers) => {
      expect(url).toBe('https://apimes.test/api/v1/studio-cloud/v1/review-pair/host-sync')
      expect(headers.authorization).toBe('Bearer aprh_test')
      const parsed: Sent = JSON.parse(body)
      sent.push(parsed)
      const answer = answers.shift()
      return answer ? answer(parsed) : { status: 500, body: null }
    },
    load: async () => null,
    save: async (state) => {
      saved = structuredClone(state)
    },
    schedule: (run) => {
      pending = run
      return () => {
        pending = null
      }
    }
  })
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve()
    }
  }
  return {
    sent,
    revoked,
    statuses,
    stop,
    saved: () => saved,
    advance: (ms: number) => {
      now += ms
    },
    async tick() {
      const run = pending
      pending = null
      run?.()
      await flush()
    },
    flush
  }
}

const answer = (
  free: string[],
  extra: Partial<{ enabled: boolean; want_offers: number; revoke_generation: number }> = {}
) => ({
  status: 200,
  body: {
    enabled: true,
    want_offers: free.length ? 0 : 1,
    revoke_generation: 0,
    next_sync_seconds: 15,
    free_device_ids: free,
    ...extra
  }
})

describe('review pairing host', () => {
  it('mints and uploads an offer at once, then the next after a phone pairs', async () => {
    const h = harness({
      answers: [
        () => answer([]),
        () => answer(['device-1']),
        // Handed out: no longer free.
        () => answer([]),
        () => answer([]),
        () => answer(['device-2'])
      ]
    })
    await h.flush()
    expect(h.sent[0].offers).toEqual([])
    expect(h.sent[1].offers.map((o) => o.device_id)).toEqual(['device-1'])
    await h.tick()
    expect(h.saved()?.current?.handedOutAt).not.toBeNull()
    h.statuses.set('device-1', 'paired')
    await h.tick()
    expect(h.sent[3].paired_devices).toBe(1)
    expect(h.sent[4].offers.map((o) => o.device_id)).toEqual(['device-2'])
    expect(h.saved()?.paired).toEqual(['device-1'])
    h.stop()
  })

  it('replaces an abandoned handed-out offer after the grace period', async () => {
    const h = harness({
      answers: [
        () => answer([]),
        () => answer(['device-1']),
        () => answer([]),
        () => answer([]),
        () => answer([]),
        () => answer(['device-2'])
      ]
    })
    await h.flush()
    await h.tick()
    await h.tick()
    expect(h.saved()?.current?.deviceId).toBe('device-1')
    h.advance(HANDED_OUT_GRACE_MS)
    await h.tick()
    // A handed-out offer is not withdrawn; APIMes keeps its record.
    expect(h.sent[4].withdraw_device_ids).toEqual([])
    expect(h.sent[5].offers.map((o) => o.device_id)).toEqual(['device-2'])
    h.stop()
  })

  it('withdraws a free offer that is about to expire and mints a new one', async () => {
    const h = harness({
      answers: [
        () => answer([]),
        () => answer(['device-1']),
        () => answer([]),
        () => answer(['device-2'])
      ]
    })
    await h.flush()
    h.advance(600_000 - 60_000)
    await h.tick()
    expect(h.sent[2].withdraw_device_ids).toEqual(['device-1'])
    expect(h.sent[3].offers.map((o) => o.device_id)).toEqual(['device-2'])
    h.stop()
  })

  it('revokes the paired phones when the revoke generation rises', async () => {
    const h = harness({
      answers: [
        () => answer([]),
        () => answer(['device-1']),
        () => answer([]),
        () => answer(['x'], { revoke_generation: 1, want_offers: 0 }),
        () => answer(['x'], { revoke_generation: 1, want_offers: 0 })
      ]
    })
    await h.flush()
    await h.tick()
    h.statuses.set('device-1', 'paired')
    await h.tick()
    expect(h.revoked).toEqual(['device-1'])
    await h.tick()
    expect(h.sent[4].applied_revoke_generation).toBe(1)
    expect(h.sent[4].paired_devices).toBe(0)
    h.stop()
  })

  it('mints nothing while the code is disabled', async () => {
    const h = harness({ answers: [() => answer([], { enabled: false, want_offers: 0 })] })
    await h.flush()
    expect(h.sent).toHaveLength(1)
    expect(h.saved()?.current).toBeNull()
    h.stop()
  })
})

describe('parsing', () => {
  it('reads answers and rejects junk', () => {
    expect(
      parseHostAnswer({ enabled: true, free_device_ids: ['a', 1], next_sync_seconds: 1 })
    ).toEqual({
      enabled: true,
      wantOffers: 0,
      revokeGeneration: 0,
      nextSyncMs: 5_000,
      freeDeviceIds: ['a']
    })
    expect(parseHostAnswer({ error: 'x' })).toBeNull()
    expect(parseHostAnswer(null)).toBeNull()
  })

  it('reads saved state and drops malformed parts', () => {
    expect(parseReviewPairHostState({ current: { deviceId: 1 }, paired: ['a', 2] })).toEqual({
      current: null,
      paired: ['a'],
      appliedRevokeGeneration: 0
    })
  })

  it('takes the host token from env or file', () => {
    const token = 'aprh_abcdefghijklmnopqrstuvwxyz'
    expect(reviewPairHostToken({ APIMES_STUDIO_REVIEW_PAIR_TOKEN: token }, () => null)).toBe(token)
    expect(reviewPairHostToken({}, () => `${token}\n`)).toBe(token)
    expect(reviewPairHostToken({}, () => 'nope')).toBeNull()
  })
})
