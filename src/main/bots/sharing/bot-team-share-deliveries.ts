// A shared bot's deliveries on its host: an invite that signed in as an Orca account, and a
// teammate's device asking to reach the bot. Each is done only once handled, so the share's next
// delivery waits for it.
import {
  botAccountShare,
  withBotShareAnswer,
  withBotShareDeviceRefused,
  withBotShareResolved,
  withBotSharesReached,
  type BotShareAnswer,
  type BotShareDeviceRefusal
} from '../../../shared/bots/sharing/bot-team-shares'
import type { ConnectorDelivery } from '../../../shared/connectors/connector-cloud-contract'
import type { Bot } from '../../../shared/bot-types'
import * as z from 'zod'
import {
  shareOfferPath,
  type ConnectorShareOfferRequest
} from '../../../shared/connector-share-contract'
import type { ConnectorCloud } from '../../connector-cloud/connector-cloud'
import {
  sealBotTeamShareOffer,
  type BotTeamShareOffer
} from '../../../shared/bots/sharing/bot-team-share-seal'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import type { BotHostUpdates } from '../../../shared/rpc-contract/bots-params'
import { DeliverAgainError } from '../../connector-cloud/connector-deliver-again'
import { RELAY_SHARE_DEVICE_CODES } from '#shared/apimes/relay-share-device-codes'
import { botSharedWithAccount } from '../team-share/bot-share-access'

type ShareResolved = Extract<ConnectorDelivery, { kind: 'share_resolved' }>
type SharedBotsEditor = {
  list: () => readonly Pick<Bot, 'id' | 'shares'>[]
  // BotController.update: the edit reads the bot as saved, inside its write queue.
  update: (
    botId: string,
    edit: (saved: Pick<Bot, 'shares'>) => Pick<BotHostUpdates, 'shares'>
  ) => Promise<unknown>
}
type ShareAccept = Extract<ConnectorDelivery, { kind: 'share_accept' }>

/** Rewrites the invite as the account; false once it was removed or is another email's. */
export async function resolveBotShareInvite(
  bots: SharedBotsEditor,
  delivery: ShareResolved
): Promise<boolean> {
  const bot = bots.list().find((entry) => entry.id === delivery.botId)
  const shares = bot?.shares ?? []
  const next = bot ? withBotShareResolved(shares, delivery) : null
  if (!bot || next === null) {
    return false
  }
  if (next === shares) {
    return true
  }
  let resolved = false
  // Applied again to the list as saved, so a removal that landed meanwhile wins.
  await bots.update(bot.id, (saved) => {
    const latest = withBotShareResolved(saved.shares ?? [], delivery)
    resolved = latest !== null
    return latest && latest !== saved.shares ? { shares: [...latest] } : {}
  })
  return resolved
}

/**
 * Binds a teammate's device to a share and mints what it connects with. One row per
 * `(devicePublicKey, botId, accountId)`, so one device key can reach several shared agents: a
 * repeat accept for the same three (its relay invite expired before the teammate's Orca used it)
 * reuses that row and mints a fresh invite, never a second row. Each call returns a new offer.
 */
export type BotShareOfferMint = (input: {
  botId: string
  accountId: string
  devicePublicKey: string
  /** From a phone's own sign-in: its pass, which must be for this account and key. */
  signedInPhone?: { phonePass: string | undefined; phoneKey: string }
}) => Promise<BotTeamShareOffer>

/** Marks the teammate's answer on the owner's list (the Share dialog shows it); false once the share
 *  isn't theirs. A decline notifies no one. */
export async function answerBotShare(
  bots: SharedBotsEditor,
  answer: BotShareAnswer & { botId: string },
  at: number
): Promise<boolean> {
  if (
    !botAccountShare(
      bots.list().find((bot) => bot.id === answer.botId)?.shares,
      answer.shareId,
      answer.accountId
    )
  ) {
    return false
  }
  await bots.update(answer.botId, (saved) => {
    const next = withBotShareAnswer(
      withBotShareDeviceRefused(saved.shares ?? [], answer, undefined),
      answer,
      at
    )
    return next !== saved.shares ? { shares: [...next] } : {}
  })
  return true
}

/** Marks accepted every share whose teammate already reaches the bot: accepted before the list kept
 *  answers. `reached` is each bot's accounts with a share device. */
export async function markReachedBotShares(
  bots: SharedBotsEditor,
  reached: ReadonlyMap<string, ReadonlySet<string>>,
  at: number
): Promise<void> {
  for (const bot of bots.list()) {
    const accounts = reached.get(bot.id)
    const shares = bot.shares ?? []
    if (accounts && withBotSharesReached(shares, accounts, at) !== shares) {
      await bots.update(bot.id, (saved) => {
        const next = withBotSharesReached(saved.shares ?? [], accounts, at)
        return next !== saved.shares ? { shares: [...next] } : {}
      })
    }
  }
}

function deviceRefusalOf(error: unknown): BotShareDeviceRefusal | null {
  const code = error instanceof Error ? error.message : null
  switch (code) {
    case RELAY_SHARE_DEVICE_CODES.limit:
      return 'full'
    case RELAY_SHARE_DEVICE_CODES.tooOften:
      return 'busy'
    case RELAY_SHARE_DEVICE_CODES.unavailable:
      return 'off'
    case null:
    default:
      return null
  }
}

/** Shows the owner why a teammate's device wasn't let in. */
export async function noteBotShareDeviceRefused(
  bots: SharedBotsEditor,
  share: { botId: string; shareId: string; accountId: string },
  refusal: BotShareDeviceRefusal
): Promise<void> {
  await bots.update(share.botId, (saved) => {
    const next = withBotShareDeviceRefused(saved.shares ?? [], share, refusal)
    return next !== saved.shares ? { shares: [...next] } : {}
  })
}

export type BotShareAcceptDeps = {
  bots: { list: () => readonly Pick<Bot, 'id' | 'shares'>[] }
  mintOffer: BotShareOfferMint
  /** Ends the account's devices on the bot, as removing its share does. */
  revokeDevices: (botId: string, accountId: string) => Promise<boolean>
  /** Marks the share accepted on the owner's list once its offer is out. */
  markAccepted?: (answer: BotShareAnswer & { botId: string }) => Promise<unknown>
  /** The relay took no more of the owner's teammates' devices: noteBotShareDeviceRefused. */
  noteRefused?: (delivery: ShareAccept, refusal: BotShareDeviceRefusal) => Promise<void>
  /** putBotShareOffer, as the signed-in account. */
  putOffer: (
    botId: string,
    shareId: string,
    request: ConnectorShareOfferRequest
  ) => Promise<{ ok: true } | { ok: false; error: string }>
}

/** PUTs the sealed offer for the teammate's next shares read. */
export async function putBotShareOffer(
  cloud: Pick<ConnectorCloud, 'call'> | null,
  botId: string,
  shareId: string,
  request: ConnectorShareOfferRequest
): Promise<{ ok: true } | { ok: false; error: string }> {
  const sent = cloud
    ? await cloud.call(shareOfferPath(botId, shareId), request, z.undefined(), { method: 'PUT' })
    : null
  return sent?.ok ? { ok: true } : { ok: false, error: sent?.error ?? 'offer_not_sent' }
}

/** Answers the accept with an offer sealed to the device; false once the share isn't that account's. */
export async function acceptBotShare(
  deps: BotShareAcceptDeps,
  delivery: ShareAccept
): Promise<boolean> {
  const currentShare = () =>
    botAccountShare(
      deps.bots.list().find((entry) => entry.id === delivery.botId)?.shares,
      delivery.shareId,
      delivery.accountId
    )
  const share = currentShare()
  if (!share) {
    return false
  }
  const mint = deps.mintOffer({
    botId: delivery.botId,
    accountId: share.accountId,
    devicePublicKey: delivery.devicePublicKey,
    ...(delivery.phone
      ? { signedInPhone: { phonePass: delivery.phonePass, phoneKey: delivery.sealKey } }
      : {})
  })
  const offer = await mint.catch(async (error: unknown) => {
    const refusal = deviceRefusalOf(error)
    if (refusal) {
      await deps.noteRefused?.(delivery, refusal)
    }
    throw refusal === 'busy' ? new DeliverAgainError() : error
  })
  // A remove that landed during the mint found no row to end; end the one just minted.
  if (!currentShare()) {
    if (!botSharedWithAccount(deps.bots.list(), delivery)) {
      await deps.revokeDevices(delivery.botId, delivery.accountId)
    }
    return false
  }
  const request: ConnectorShareOfferRequest = {
    v: 1,
    devicePublicKey: delivery.devicePublicKey,
    sealedOffer: sealBotTeamShareOffer(NODE_PAIRED_E2EE_PRIMITIVES, {
      sealKey: delivery.sealKey,
      offer
    })
  }
  const sent = await deps.putOffer(delivery.botId, delivery.shareId, request)
  if (!sent.ok) {
    // Refused with why: the teammate's Orca asks again, with the same key.
    throw new Error(sent.error)
  }
  await deps.markAccepted?.({ ...delivery, answer: 'accepted' })
  return true
}
