import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { withBotShareAnswer, type BotShare } from '../../../shared/bots/sharing/bot-team-shares'
import {
  openBotTeamShareOffer,
  type BotTeamShareOffer
} from '../../../shared/bots/sharing/bot-team-share-seal'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import {
  acceptBotShare,
  noteBotShareReached,
  resolveBotShareInvite,
  type BotShareAcceptDeps
} from './bot-team-share-deliveries'
import { botSharedWithAccount } from '../team-share/bot-share-access'
import { BotShareDeviceStore } from '../../runtime/rpc/server/pairing/bot-share-device-store'
import { resultOfError } from '../../connector-cloud/connector-deliver-again'
import { connectorBots } from '../../connector-cloud/connector-places'
import { makeTestBot } from '../core/bot.test-fixture'
import { withTeamSharingOn } from '../team-share/team-sharing-switch.test-fixture'

withTeamSharingOn()

const primitives = NODE_PAIRED_E2EE_PRIMITIVES
const device = primitives.generateKeyPair()
const sealKeys = primitives.generateKeyPair()
const key = (bytes: Uint8Array) => primitives.publicKeyToBase64(bytes)

const alice = {
  kind: 'account' as const,
  shareId: 'share-alice',
  accountId: 'acct-alice',
  name: 'Alice',
  email: 'alice@example.com',
  addedAt: 1
}
const shares: BotShare[] = [
  alice,
  { kind: 'invite', shareId: 'share-bob', email: 'bob@example.com', addedAt: 1 }
]

const offer: BotTeamShareOffer = {
  v: 1,
  relay: {
    v: 1,
    directorUrl: 'https://director.example.com',
    cellUrl: 'https://cell.example.com',
    assignmentEpoch: 1,
    relayHostId: 'AAAAAAAAAAAAAAAA',
    inviteToken: 'A'.repeat(43),
    e2eeFraming: 2,
    inviteExpiresAt: 2
  },
  hostPublicKeyB64: key(primitives.generateKeyPair().publicKey),
  deviceId: 'share-device-1',
  botId: 'bot-1'
}

function accept(shareId: string, accountId: string) {
  return {
    kind: 'share_accept' as const,
    deliveryId: 'd1',
    expiresAt: 10,
    conversation: { source: 'orca' as const, externalId: shareId },
    shareId,
    botId: 'bot-1',
    accountId,
    devicePublicKey: key(device.publicKey),
    sealKey: key(sealKeys.publicKey)
  }
}

function deps(sent: { ok: true } | { ok: false; error: string }) {
  const putOffer = vi.fn<BotShareAcceptDeps['putOffer']>(async () => sent)
  const mintOffer = vi.fn<BotShareAcceptDeps['mintOffer']>(async () => offer)
  const value: BotShareAcceptDeps = {
    bots: { list: () => [{ id: 'bot-1', shares }] },
    mintOffer,
    revokeDevices: vi.fn(async () => true),
    putOffer
  }
  return { value, putOffer, mintOffer }
}

describe('share accept on the host', () => {
  it('answers only the account the share names, with the offer sealed to its seal key', async () => {
    const { value, putOffer, mintOffer } = deps({ ok: true })
    await expect(acceptBotShare(value, accept('share-alice', 'acct-eve'))).resolves.toBe(false)
    await expect(acceptBotShare(value, accept('share-bob', 'acct-bob'))).resolves.toBe(false)
    expect(mintOffer).not.toHaveBeenCalled()

    await expect(acceptBotShare(value, accept('share-alice', 'acct-alice'))).resolves.toBe(true)
    expect(mintOffer).toHaveBeenCalledWith({
      botId: 'bot-1',
      accountId: 'acct-alice',
      devicePublicKey: key(device.publicKey)
    })
    const [botId, shareId, body] = putOffer.mock.calls[0]!
    expect([botId, shareId, body.devicePublicKey]).toEqual([
      'bot-1',
      'share-alice',
      key(device.publicKey)
    ])
    const open = (secretKey: Uint8Array) =>
      openBotTeamShareOffer(primitives, {
        sealSecretKey: secretKey,
        sealed: body.sealedOffer,
        expect: { botId: 'bot-1' }
      })
    expect(open(sealKeys.secretKey)).toEqual(offer)
    expect(open(device.secretKey)).toBeNull()
  })

  it('tells the owner when the relay takes no shared devices from the account, and doesn’t ask again', async () => {
    const { value, putOffer } = deps({ ok: true })
    const noteRefused = vi.fn(async () => {})
    const mintOffer = async () => {
      throw new Error('share_devices_unavailable')
    }
    const failed = await acceptBotShare(
      { ...value, mintOffer, noteRefused },
      accept('share-alice', 'acct-alice')
    ).catch((error: unknown) => error)
    expect(noteRefused).toHaveBeenCalledWith(
      expect.objectContaining({ shareId: 'share-alice' }),
      'off'
    )
    expect(resultOfError(failed)).toEqual({
      outcome: 'refused',
      reason: 'share_devices_unavailable'
    })
    expect(putOffer).not.toHaveBeenCalled()
  })

  it('ends the device it minted when the share was removed meanwhile, even if that revoke fails', async () => {
    let listed = shares
    const bots = { list: () => [{ id: 'bot-1', shares: listed }] }
    const store = new BotShareDeviceStore(
      mkdtempSync(join(tmpdir(), 'orca-share-race-')),
      (grant) => botSharedWithAccount(bots.list(), grant)
    )
    let deviceId = ''
    const { value, putOffer } = deps({ ok: true })
    const revokeDevices = vi.fn<BotShareAcceptDeps['revokeDevices']>(async () => false)
    const accepted = acceptBotShare(
      {
        ...value,
        bots,
        revokeDevices,
        mintOffer: async (ask) => {
          // The owner removes Alice after the accept was checked, before its row is written.
          listed = []
          deviceId = (
            await store.add({ ...ask, scope: 'runtime', devicePublicKeyB64: ask.devicePublicKey })
          ).deviceId
          return offer
        }
      },
      accept('share-alice', 'acct-alice')
    )
    await expect(accepted).resolves.toBe(false)
    expect(revokeDevices).toHaveBeenCalledExactlyOnceWith('bot-1', 'acct-alice')
    expect(putOffer).not.toHaveBeenCalled()
    // The revoke failed and the row is left, yet it signs in as nothing.
    expect(store.get(deviceId)).not.toBeNull()
    expect(store.lookupDeviceKey(deviceId)).toEqual({ kind: 'refused' })
  })

  it('sends the same offer again while the cloud doesn’t answer, then says so to the owner', async () => {
    const { value, mintOffer } = deps({ ok: true })
    const lost = { ok: false as const, error: 'offer_not_sent', status: null }
    const waits: number[] = []
    const wait = async (ms: number) => void waits.push(ms)
    const markAccepted = vi.fn(async () => {})
    const noteRefused = vi.fn(async () => {})
    const putOffer = vi
      .fn<BotShareAcceptDeps['putOffer']>(async () => lost)
      .mockResolvedValueOnce({ ...lost, status: 503, retryAfterMs: 5_000 })
      .mockResolvedValueOnce(lost)
      .mockResolvedValueOnce({ ok: true })
    const run = { ...value, putOffer, wait, markAccepted, noteRefused }
    await expect(acceptBotShare(run, accept('share-alice', 'acct-alice'))).resolves.toBe(true)
    expect(waits).toEqual([5_000, 10_000])
    expect(mintOffer).toHaveBeenCalledTimes(1)
    expect(new Set(putOffer.mock.calls.map(([, , body]) => body.sealedOffer)).size).toBe(1)
    expect(markAccepted).toHaveBeenCalledTimes(1)
    expect(noteRefused).not.toHaveBeenCalled()

    putOffer.mockClear()
    await expect(acceptBotShare(run, accept('share-alice', 'acct-alice'))).rejects.toThrow(
      'offer_not_sent'
    )
    expect(putOffer).toHaveBeenCalledTimes(4)
    expect(noteRefused).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'unsent')
    expect(markAccepted).toHaveBeenCalledTimes(1)
  })

  it('sends no offer again once the share was removed between tries, and ends the device', async () => {
    let listed = shares
    const { value } = deps({ ok: true })
    const putOffer = vi.fn<BotShareAcceptDeps['putOffer']>(async () => ({
      ok: false,
      error: 'offer_not_sent',
      status: 502
    }))
    const revokeDevices = vi.fn<BotShareAcceptDeps['revokeDevices']>(async () => true)
    const accepted = acceptBotShare(
      {
        ...value,
        bots: { list: () => [{ id: 'bot-1', shares: listed }] },
        putOffer,
        revokeDevices,
        wait: async () => {
          listed = []
        }
      },
      accept('share-alice', 'acct-alice')
    )
    await expect(accepted).resolves.toBe(false)
    expect(putOffer).toHaveBeenCalledTimes(1)
    expect(revokeDevices).toHaveBeenCalledExactlyOnceWith('bot-1', 'acct-alice')
  })

  it('sends an offer no more once its connection stops or another account signs in, and tells the owner nothing', async () => {
    const { value } = deps({ ok: true })
    for (const end of ['stop', 'switch'] as const) {
      const stopped = new AbortController()
      let account = 'acct-owner'
      const noteRefused = vi.fn(async () => {})
      const putOffer = vi.fn<BotShareAcceptDeps['putOffer']>(async () => ({
        ok: false,
        error: 'offer_not_sent',
        status: null
      }))
      const failed = await acceptBotShare(
        {
          ...value,
          putOffer,
          noteRefused,
          account: () => account,
          signal: stopped.signal,
          wait: async () => {
            if (end === 'stop') {
              stopped.abort()
              throw new Error('aborted')
            }
            account = 'acct-other'
          }
        },
        accept('share-alice', 'acct-alice')
      ).catch((error: unknown) => error)
      // Not answered, so the owner's next connection is handed the accept again.
      expect([end, resultOfError(failed)]).toEqual([
        end,
        { outcome: 'refused', reason: 'try_again' }
      ])
      expect(putOffer).toHaveBeenCalledTimes(1)
      expect(noteRefused).not.toHaveBeenCalled()
    }
  })

  it('counts an offer whose answer was lost as arrived once the device signs in, before or after giving up', async () => {
    const { value } = deps({ ok: true })
    let signIns = 0
    const markAccepted = vi.fn(async () => {})
    const noteRefused = vi.fn(async () => {})
    const putOffer = vi.fn<BotShareAcceptDeps['putOffer']>(async () => ({
      ok: false,
      error: 'offer_not_sent',
      status: null
    }))
    const wait = async () => void signIns++
    await expect(
      acceptBotShare(
        { ...value, putOffer, markAccepted, noteRefused, signIns: () => signIns, wait },
        accept('share-alice', 'acct-alice')
      )
    ).resolves.toBe(true)
    expect(putOffer).toHaveBeenCalledTimes(1)
    expect(markAccepted).toHaveBeenCalledTimes(1)
    expect(noteRefused).not.toHaveBeenCalled()

    const reached = async (deviceRefused: 'unsent' | 'full' | 'plan') => {
      let saved: BotShare[] = [{ ...alice, deviceRefused }]
      const bots = {
        list: () => [{ id: 'bot-1', shares: saved }],
        update: async (
          _botId: string,
          edit: (bot: { shares?: BotShare[] }) => { shares?: BotShare[] }
        ) => {
          saved = edit({ shares: saved }).shares ?? saved
        }
      }
      await noteBotShareReached(bots, { botId: 'bot-1', accountId: 'acct-alice' }, 9)
      return saved[0]
    }
    expect(await reached('unsent')).toEqual({ ...alice, acceptedAt: 9 })
    expect(await reached('full')).toEqual({ ...alice, deviceRefused: 'full' })
    expect(await reached('plan')).toEqual({ ...alice, deviceRefused: 'plan' })
  })
})

describe('a share its teammate declined', () => {
  const declined: BotShare[] = [
    {
      kind: 'account',
      shareId: 'share-alice',
      accountId: 'acct-alice',
      name: 'Alice',
      email: 'alice@example.com',
      addedAt: 1,
      declinedAt: 5
    },
    shares[1]!
  ]

  it('grants nothing: no offer, no device signs in, no later answer, and the hello omits it', async () => {
    const { value, mintOffer, putOffer } = deps({ ok: true })
    const bots = { list: () => [{ id: 'bot-1', shares: declined }] }
    await expect(
      acceptBotShare({ ...value, bots }, accept('share-alice', 'acct-alice'))
    ).resolves.toBe(false)
    expect(mintOffer).not.toHaveBeenCalled()
    expect(putOffer).not.toHaveBeenCalled()

    expect(botSharedWithAccount(bots.list(), { botId: 'bot-1', accountId: 'acct-alice' })).toBe(
      false
    )
    const answer = { shareId: 'share-alice', accountId: 'acct-alice', answer: 'accepted' as const }
    expect(withBotShareAnswer(declined, answer, 9)).toBe(declined)

    const hello = connectorBots({
      getBots: () => [makeTestBot({ id: 'bot-1', shares: declined })]
    })
    expect(hello[0]?.sharedWith).toEqual([{ shareId: 'share-bob', email: 'bob@example.com' }])
  })

  it('goes to the cloud with the invited email, whether or not its account is known', () => {
    const hello = connectorBots({ getBots: () => [makeTestBot({ id: 'bot-1', shares })] })
    expect(hello[0]?.sharedWith).toEqual([
      { shareId: 'share-alice', accountId: 'acct-alice', email: 'alice@example.com' },
      { shareId: 'share-bob', email: 'bob@example.com' }
    ])
  })
})

describe('invite resolved on the host', () => {
  const invite: BotShare = {
    kind: 'invite',
    shareId: 'share-carol',
    email: 'carol@example.com',
    addedAt: 1
  }
  const resolved = {
    kind: 'share_resolved' as const,
    deliveryId: 'd2',
    expiresAt: 10,
    conversation: { source: 'orca' as const, externalId: 'share-carol' },
    shareId: 'share-carol',
    botId: 'bot-1',
    email: 'carol@example.com',
    accountId: 'acct-carol'
  }
  function hostWith(listed: BotShare[], saved: BotShare[]) {
    const writes: (BotShare[] | undefined)[] = []
    const bots = {
      list: () => [{ id: 'bot-1', shares: listed }],
      update: async (
        _botId: string,
        edit: (bot: { shares?: BotShare[] }) => { shares?: BotShare[] }
      ) => {
        writes.push(edit({ shares: saved }).shares)
      }
    }
    return { bots, writes }
  }

  it('is refused, writing nothing, when the invite was removed before or during the write', async () => {
    const removedBefore = hostWith([], [])
    await expect(resolveBotShareInvite(removedBefore.bots, resolved)).resolves.toBe(false)
    expect(removedBefore.writes).toEqual([])
    const removedDuring = hostWith([invite], [])
    await expect(resolveBotShareInvite(removedDuring.bots, resolved)).resolves.toBe(false)
    expect(removedDuring.writes).toEqual([undefined])
  })
})
