// A shared bot's deliveries on its host: an invite that signed in as an Orca account, and a
// teammate's device asking to reach the bot. Each is done only once handled, so the share's next
// delivery waits for it.
import {
  botAccountShare,
  withBotShareAnswer,
  withBotShareDeviceRefused,
  withBotShareUnsentCleared,
  withBotShareResolved,
  withBotSharesReached,
  type BotShareAnswer,
  type BotShareDeviceRefusal
} from '../../../shared/bots/sharing/bot-team-shares'
import type { ConnectorDelivery } from '../../../shared/connectors/connector-cloud-contract'
import type { Bot } from '../../../shared/bot-types'
import { setTimeout as delay } from 'node:timers/promises'
import * as z from 'zod'
import {
  shareOfferPath,
  UNKNOWN_SHARE_REFUSAL,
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
import {
  connectorStop,
  connectorStopNeedsSignIn
} from '../../connector-cloud/connector-cloud-request'
import { CONNECTOR_PLAN_REQUIRED } from '#shared/bots/connector-access'
import { RELAY_SHARE_DEVICE_CODES } from '#shared/apimes/relay-share-device-codes'
import { traceShareStep } from './share-pairing-trace'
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

/** A teammate's device signed in: they are in, so an offer that seemed lost arrived. */
export async function noteBotShareReached(
  bots: SharedBotsEditor,
  { botId, accountId }: { botId: string; accountId: string },
  at: number
): Promise<void> {
  const shares = bots.list().find((bot) => bot.id === botId)?.shares ?? []
  if (withBotShareUnsentCleared(shares, accountId) === shares) {
    return
  }
  await bots.update(botId, (saved) => {
    const latest = saved.shares ?? []
    const cleared = withBotShareUnsentCleared(latest, accountId)
    return cleared === latest
      ? {}
      : { shares: [...withBotSharesReached(cleared, new Set([accountId]), at)] }
  })
}

export type BotShareAcceptDeps = {
  bots: { list: () => readonly Pick<Bot, 'id' | 'shares'>[] }
  mintOffer: BotShareOfferMint
  /** Ends the account's devices on the bot, as removing its share does. */
  revokeDevices: (botId: string, accountId: string) => Promise<boolean>
  /** Marks the share accepted on the owner's list once its offer is out. */
  markAccepted?: (answer: BotShareAnswer & { botId: string }) => Promise<unknown>
  /** The relay took no more of the owner's teammates' devices, or the offer never went out:
   *  noteBotShareDeviceRefused. */
  noteRefused?: (delivery: ShareAccept, refusal: BotShareDeviceRefusal) => Promise<void>
  /** putBotShareOffer, as the signed-in account. */
  putOffer: (
    botId: string,
    shareId: string,
    request: ConnectorShareOfferRequest,
    signal?: AbortSignal
  ) => Promise<BotShareOfferSent>
  /** The signed-in account: an offer started as one is never sent as another. */
  account?: () => string | null
  /** Ends with the connection that handed out the accept; the next one hands it out again. */
  signal?: AbortSignal
  /** How often the device has signed in here since start. */
  signIns?: (deviceId: string) => number
  wait?: (ms: number, signal?: AbortSignal) => Promise<unknown>
}

export type BotShareOfferSent =
  | { ok: true }
  | {
      ok: false
      error: string
      status?: number | null
      cause?: string
      retryAfterMs?: number | null
    }

// Within the ten minutes the offer's relay invite lives; past these the teammate's computer asks again.
const OFFER_RETRY_MS = [2_000, 10_000, 30_000] as const
const MAX_OFFER_RETRY_MS = 60_000
const GATEWAY_ERROR = 'gateway_error'

/** No answer, a busy cloud or a 5xx: the same offer may go through in a moment. */
function offerMayGoThrough(sent: Extract<BotShareOfferSent, { ok: false }>): boolean {
  return (
    sent.status === null || sent.status === 429 || (sent.status !== undefined && sent.status >= 500)
  )
}

/** What the owner is told of an offer that didn't go out; null when the sign-in is why, which has its own notice. */
function offerRefusal({
  error,
  status
}: Extract<BotShareOfferSent, { ok: false }>): BotShareDeviceRefusal | null {
  const stop = connectorStop({ ok: false, status: status ?? null, error, retryAfterMs: null })
  if (error === UNKNOWN_SHARE_REFUSAL || status === 401 || connectorStopNeedsSignIn(stop)) {
    return null
  }
  if (error === 'plan_lapsed' || error === CONNECTOR_PLAN_REQUIRED) {
    return 'plan'
  }
  return status === 403 && error !== GATEWAY_ERROR ? 'off' : 'unsent'
}

const offerFailure = (sent: Extract<BotShareOfferSent, { ok: false }>) => ({
  code: sent.error,
  status: sent.status,
  cause: sent.cause
})

/** PUTs the sealed offer for the teammate's next shares read. */
export async function putBotShareOffer(
  cloud: Pick<ConnectorCloud, 'call'> | null,
  botId: string,
  shareId: string,
  request: ConnectorShareOfferRequest,
  signal?: AbortSignal
): Promise<BotShareOfferSent> {
  const sent = cloud
    ? await cloud.call(shareOfferPath(botId, shareId), request, z.undefined(), {
        method: 'PUT',
        ...(signal ? { signal } : {})
      })
    : null
  if (sent?.ok) {
    return { ok: true }
  }
  return {
    ok: false,
    error: sent?.error ?? (sent?.gateway ? GATEWAY_ERROR : 'offer_not_sent'),
    ...(sent ? { status: sent.status, retryAfterMs: sent.retryAfterMs } : {}),
    ...(sent?.cause ? { cause: sent.cause } : {})
  }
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
  const account = deps.account?.()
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
    traceShareStep('mint', delivery.shareId, {
      outcome: refusal === 'busy' ? 'retry' : 'failed',
      code: error instanceof Error ? error.message : undefined
    })
    if (refusal) {
      await deps.noteRefused?.(delivery, refusal)
    }
    throw refusal === 'busy' ? new DeliverAgainError() : error
  })
  // A remove that landed during the mint found no row to end; end the one just minted.
  const endedMeanwhile = async (): Promise<boolean> => {
    if (currentShare()) {
      return false
    }
    if (!botSharedWithAccount(deps.bots.list(), delivery)) {
      await deps.revokeDevices(delivery.botId, delivery.accountId)
    }
    return true
  }
  if (await endedMeanwhile()) {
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
  const { signal, wait = (ms: number) => delay(ms, undefined, { ref: false, signal }) } = deps
  const leaveIfStopped = (): void => {
    if (signal?.aborted || deps.account?.() !== account) {
      throw new DeliverAgainError()
    }
  }
  const signIns = () => deps.signIns?.(offer.deviceId) ?? 0
  const signInsBefore = signIns()
  let traced = ''
  let sent: BotShareOfferSent
  for (let tries = 0; ; tries++) {
    leaveIfStopped()
    sent = await deps.putOffer(delivery.botId, delivery.shareId, request, signal)
    if (sent.ok) {
      break
    }
    leaveIfStopped()
    const retryMs = OFFER_RETRY_MS[tries]
    if (retryMs === undefined || !offerMayGoThrough(sent)) {
      break
    }
    const failure = offerFailure(sent)
    if (traced !== `${failure.code} ${failure.status}`) {
      traced = `${failure.code} ${failure.status}`
      traceShareStep('offer', delivery.shareId, { outcome: 'retry', ...failure })
    }
    // The stop ends the wait early; the next turn leaves.
    await wait(
      Math.max(retryMs, Math.min(sent.retryAfterMs ?? 0, MAX_OFFER_RETRY_MS)),
      signal
    ).catch(() => {})
    if (await endedMeanwhile()) {
      return false
    }
    if (signIns() !== signInsBefore) {
      break
    }
  }
  // Only the answer was lost: the device used the offer.
  const arrived = sent.ok || signIns() !== signInsBefore
  traceShareStep('offer', delivery.shareId, {
    outcome: arrived ? 'done' : 'failed',
    ...(sent.ok ? {} : offerFailure(sent))
  })
  if (!sent.ok && !arrived) {
    const refusal = offerRefusal(sent)
    if (refusal) {
      await deps.noteRefused?.(delivery, refusal)
    }
    // Refused with why: the teammate's Orca asks again, with the same key.
    throw new Error(sent.error)
  }
  await deps.markAccepted?.({ ...delivery, answer: 'accepted' })
  return true
}
