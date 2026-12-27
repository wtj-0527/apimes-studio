import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import {
  CONNECTOR_CLOUD_BOT_SHARES_FEATURE,
  CONNECTOR_LIMITS,
  ConnectorDeliverySchema,
  ConnectorShareAcceptRequestSchema,
  ConnectorShareDeclineRequestSchema,
  ConnectorShareDeviceRequestSchema,
  ConnectorShareHoldRequestSchema,
  ConnectorShareOfferRequestSchema,
  ConnectorSharesMineSchema,
  normalizeShareEmail,
  type ConnectorHelloRequest,
  type ConnectorShareError,
  type ShareHeldMessage
} from '@apimes-cloud/connector-contract'
import type { Reply } from './github-auth.js'
import type { Outbox, Owner } from './outbox.js'
import type { WakeHub } from './wake.js'

const DAY = 86400000
const MAX_WAITING_MESSAGES = 50
const MAX_WAITING_BYTES = 20 * 1024 * 1024
const MAX_WAITING_ACCEPTS = 20
const MAX_SHARE_DEVICES = 20

export type Guest = { account: string; email: string | null; name?: string | undefined }
type Row = {
  id: string
  account: string
  machine: string
  bot: string
  email: string | null
  guest: string | null
  declined: number
  accepted: number
}
const refuse = (status: number, error: ConnectorShareError): Reply => [status, { error }]
const unknown = refuse(404, 'unknown_share')

/** Bots shared with other accounts: who may reach which, and what waits for the host, in order. */
export class Shares {
  constructor(
    private readonly outbox: Outbox,
    private readonly hub: WakeHub,
    private readonly maxPerBot: number
  ) {}
  private get db() {
    return this.outbox.db
  }

  /** Replaces the host's shares with its hello's; one it no longer lists ends at once. */
  hello(owner: Owner, hello: ConnectorHelloRequest, ownerName: string | null) {
    const on = ownerName !== null && hello.features.includes(CONNECTOR_CLOUD_BOT_SHARES_FEATURE)
    this.db
      .prepare('UPDATE hosts SET sharing=?,owner_name=? WHERE account=? AND machine=?')
      .run(Number(on), ownerName, ...owner)
    if (!on || !hello.bots) {
      return
    }
    const listed = new Map(
      hello.bots.flatMap((bot) =>
        (bot.sharedWith ?? []).map((entry) => [entry.shareId, { bot: bot.id, entry }] as const)
      )
    )
    const counts = new Map<string, number>()
    for (const row of this.hosted(owner)) {
      const now = listed.get(row.id)
      const same =
        now &&
        now.bot === row.bot &&
        ('accountId' in now.entry
          ? row.guest === now.entry.accountId
          : row.email === now.entry.email)
      if (!same) {
        this.remove(row)
      } else if (!row.declined) {
        counts.set(row.bot, (counts.get(row.bot) ?? 0) + 1)
      }
    }
    for (const [id, { bot, entry }] of listed) {
      const guest = 'accountId' in entry ? entry.accountId : null
      const email = 'email' in entry ? entry.email : null
      const taken = this.row(id)
      if (guest === owner[0] || (taken && taken.account !== owner[0])) {
        continue
      }
      if (taken && taken.machine === owner[1]) {
        continue
      }
      if ((counts.get(bot) ?? 0) >= this.maxPerBot) {
        this.outbox.metrics?.inc('shares_over_limit_total')
        continue
      }
      // The same account's bot moved to another of its computers: the share follows it.
      if (taken) {
        this.remove(taken)
      }
      counts.set(bot, (counts.get(bot) ?? 0) + 1)
      this.db
        .prepare('INSERT INTO shares VALUES(?,?,?,?,?,?,?,0)')
        .run(id, ...owner, bot, email, guest, taken?.declined ?? 0)
      this.hub.guestChanged({ account: guest, email })
    }
  }
  private remove(row: Row) {
    this.db.prepare('DELETE FROM shares WHERE id=?').run(row.id)
    this.hub.guestChanged({ account: row.guest, email: row.email })
  }
  private hosted(owner: Owner) {
    return this.db
      .prepare('SELECT * FROM shares WHERE account=? AND machine=?')
      .all(...owner) as Row[]
  }
  private row(id: string) {
    return this.db.prepare('SELECT * FROM shares WHERE id=?').get(id) as Row | undefined
  }
  private send(row: Row, fields: object, now = Date.now()) {
    const delivery = ConnectorDeliverySchema.parse({
      deliveryId: `sh_${randomBytes(16).toString('base64url')}`,
      seq: now,
      expiresAt: now + CONNECTOR_LIMITS.requestWaitMs,
      conversation: { source: 'orca', externalId: row.id },
      shareId: row.id,
      botId: row.bot,
      ...fields
    })
    const owner: Owner = [row.account, row.machine]
    const result = this.outbox.enqueue(owner, delivery, now, { lane: row.id })
    if (result === 'queued') {
      this.hub.wake(owner)
    }
    return result === 'queued' ? delivery.deliveryId : null
  }
  /** The host's hello, while it shares and its owner's plan runs. */
  private hostOf(row: Row): ConnectorHelloRequest | null {
    const host = this.db
      .prepare('SELECT hello FROM hosts WHERE account=? AND machine=? AND sharing=1')
      .get(row.account, row.machine)
    return host && !this.outbox.lapsed(row.account, Date.now())
      ? JSON.parse(String(host.hello))
      : null
  }

  /** What is shared with the caller; an invite to their verified email becomes theirs here. */
  mine(guest: Guest): Reply {
    if (!guest.email) {
      return [200, { v: 1, shares: [] }]
    }
    const email = normalizeShareEmail(guest.email)
    const invited = this.db
      .prepare(
        'SELECT s.* FROM shares s JOIN hosts h USING(account,machine) WHERE s.guest IS NULL AND s.email=? AND s.account!=? AND h.sharing=1'
      )
      .all(email, guest.account) as Row[]
    for (const row of invited) {
      const name = guest.name?.trim().slice(0, CONNECTOR_LIMITS.maxDisplayTextLength)
      const fields = { kind: 'share_resolved', email, accountId: guest.account }
      if (this.send(row, { ...fields, ...(name ? { name } : {}) })) {
        this.db.prepare('UPDATE shares SET guest=? WHERE id=?').run(guest.account, row.id)
      }
    }
    const now = Date.now()
    const rows = this.db
      .prepare(
        'SELECT s.*,h.hello,h.owner_name FROM shares s JOIN hosts h USING(account,machine) WHERE s.guest=? AND s.declined=0 AND h.sharing=1 ORDER BY s.rowid'
      )
      .all(guest.account) as (Row & { hello: string; owner_name: string | null })[]
    const shares = rows.flatMap((row) => {
      const hello: ConnectorHelloRequest = JSON.parse(row.hello)
      const bot = hello.bots?.find(({ id }) => id === row.bot)
      if (!bot) {
        return []
      }
      const offers = this.db
        .prepare(
          'SELECT device_key devicePublicKey,sealed sealedOffer FROM share_offers WHERE share=? AND at>?'
        )
        .all(row.id, now - DAY)
      return [
        {
          shareId: row.id,
          botId: row.bot,
          botName: bot.name,
          ownerName: (hello.ownerName || row.owner_name || hello.hostName).slice(
            0,
            CONNECTOR_LIMITS.maxDisplayTextLength
          ),
          hostOnline:
            this.hub.isOnline([row.account, row.machine]) && !this.outbox.lapsed(row.account, now),
          state: row.accepted ? 'ready' : 'needs-accept',
          botPurpose: bot.botPurpose,
          agentCard: bot.agentCard,
          hostKey: hello.hostKey,
          offers,
          held: this.held(row.id)
        }
      ]
    })
    return [200, ConnectorSharesMineSchema.parse({ v: 1, shares })]
  }
  hasOffer(guest: Guest, share: string, device: string) {
    return Boolean(
      this.db
        .prepare(
          'SELECT 1 FROM share_offers o JOIN shares s ON s.id=o.share WHERE s.id=? AND s.guest=? AND o.device_key=?'
        )
        .get(share, guest.account, device)
    )
  }

  /** The caller's own part of a share: accept, decline, or a message for a host that is away. */
  act(guest: Guest, share: string, verb: string, input: unknown): Reply {
    if (!guest.email) {
      return refuse(403, 'email_not_verified')
    }
    const row = this.row(share)
    if (!row || row.guest !== guest.account) {
      return unknown
    }
    if (verb === 'decline') {
      return this.decline(row, input)
    }
    if (row.declined) {
      return unknown
    }
    return verb === 'accept' ? this.accept(row, input) : this.hold(row, input)
  }
  private waiting(share: string, kind: string) {
    return this.db
      .prepare(
        "SELECT count(*) n,coalesce(sum(length(body)),0) bytes FROM deliveries WHERE lane=? AND state!='done' AND expires>? AND json_extract(body,'$.kind')=?"
      )
      .get(share, Date.now(), kind) as { n: number; bytes: number }
  }
  private accept(row: Row, input: unknown): Reply {
    const { devicePublicKey, sealKey, deviceName } = ConnectorShareAcceptRequestSchema.parse(input)
    if (!this.hostOf(row)) {
      return refuse(409, 'host_not_sharing')
    }
    const asked = this.db
      .prepare(
        "SELECT 1 FROM deliveries WHERE lane=? AND state!='done' AND expires>? AND json_extract(body,'$.kind')='share_accept' AND json_extract(body,'$.devicePublicKey')=? AND json_extract(body,'$.sealKey')=?"
      )
      .get(row.id, Date.now(), devicePublicKey, sealKey)
    if (!asked) {
      if (this.waiting(row.id, 'share_accept').n >= MAX_WAITING_ACCEPTS) {
        return [429]
      }
      const fields = { kind: 'share_accept', accountId: row.guest, devicePublicKey, sealKey }
      if (!this.send(row, { ...fields, ...(deviceName ? { deviceName } : {}) })) {
        return [503]
      }
      // The offer to come replaces it, and a wait for that one must not end on this.
      this.db
        .prepare('DELETE FROM share_offers WHERE share=? AND device_key=?')
        .run(row.id, devicePublicKey)
    }
    return [202, { status: 'queued' }]
  }
  private decline(row: Row, input: unknown): Reply {
    ConnectorShareDeclineRequestSchema.parse(input)
    if (!row.declined) {
      if (!this.send(row, { kind: 'share_declined', accountId: row.guest })) {
        return [503]
      }
      this.db.prepare('UPDATE shares SET declined=1,accepted=0 WHERE id=?').run(row.id)
      this.db.prepare('DELETE FROM share_offers WHERE share=?').run(row.id)
      this.db.prepare('DELETE FROM share_devices WHERE share=?').run(row.id)
      this.db
        .prepare(
          "DELETE FROM deliveries WHERE lane=? AND state='queued' AND json_extract(body,'$.kind') IN ('share_accept','share_send')"
        )
        .run(row.id)
      this.hub.guestChanged({ account: row.guest })
    }
    return [200, { status: 'declined' }]
  }
  private hold(row: Row, input: unknown): Reply {
    const { clientMessageId, sealed } = ConnectorShareHoldRequestSchema.parse(input)
    if (!this.hostOf(row)?.hostKey) {
      return refuse(409, 'host_not_sharing')
    }
    if (
      this.db
        .prepare('SELECT 1 FROM share_held WHERE share=? AND message=?')
        .get(row.id, clientMessageId)
    ) {
      return [200, { status: 'duplicate' }]
    }
    const { n, bytes } = this.waiting(row.id, 'share_send')
    if (n >= MAX_WAITING_MESSAGES || bytes + sealed.length > MAX_WAITING_BYTES) {
      return [429]
    }
    const accountId = row.guest
    const delivery = this.send(row, { kind: 'share_send', accountId, clientMessageId, sealed })
    if (!delivery) {
      return [503]
    }
    this.db
      .prepare('INSERT INTO share_held VALUES(?,?,?,?,?)')
      .run(row.id, accountId, clientMessageId, delivery, Date.now())
    return [200, { status: 'held' }]
  }
  private held(share: string): ShareHeldMessage[] {
    const now = Date.now()
    return this.db
      .prepare(
        `SELECT m.message clientMessageId,CASE
 WHEN d.state='done' AND json_extract(d.result,'$.outcome')='accepted' THEN 'delivered'
 WHEN d.state!='done' AND d.expires>? THEN 'waiting' ELSE 'not_sent' END state
 FROM share_held m LEFT JOIN deliveries d ON d.id=m.delivery WHERE m.share=? AND m.at>? ORDER BY m.at DESC LIMIT ?`
      )
      .all(
        now,
        share,
        now - CONNECTOR_LIMITS.requestWaitMs,
        CONNECTOR_LIMITS.maxShareHeldStates
      ) as ShareHeldMessage[]
  }

  /** A teammate's phone, by the credential its host gave it: only this share's messages. */
  phone(credential: string, share: string, method: string, input: unknown): Reply {
    const hash = createHash('sha256').update(credential).digest('base64url')
    const device = this.db
      .prepare('SELECT 1 FROM share_devices WHERE hash=? AND share=?')
      .get(hash, share)
    const row = device && this.row(share)
    if (!row || row.declined || !row.guest) {
      return unknown
    }
    return method === 'POST'
      ? this.hold(row, input)
      : [200, { v: 1, held: this.held(share) }]
  }

  /** The host's answers: a sealed offer for one device, and its teammates' phones' credentials. */
  host(owner: Owner, method: string, path: string, input: unknown): Reply {
    const [bot, share, what, device, ...rest] = path.split('/').map((part) => {
      try {
        return decodeURIComponent(part)
      } catch {
        return ''
      }
    })
    const row = share ? this.row(share) : undefined
    if (
      rest.length ||
      !row ||
      row.bot !== bot ||
      row.account !== owner[0] ||
      row.machine !== owner[1] ||
      !row.guest ||
      row.declined
    ) {
      return unknown
    }
    if (what === 'offer' && !device && method === 'PUT') {
      const { devicePublicKey, sealedOffer } = ConnectorShareOfferRequestSchema.parse(input)
      this.db
        .prepare('INSERT OR REPLACE INTO share_offers VALUES(?,?,?,?)')
        .run(row.id, devicePublicKey, sealedOffer, Date.now())
      this.db
        .prepare(
          'DELETE FROM share_offers WHERE share=? AND device_key NOT IN (SELECT device_key FROM share_offers WHERE share=? ORDER BY at DESC LIMIT ?)'
        )
        .run(row.id, row.id, MAX_SHARE_DEVICES)
      this.db.prepare('UPDATE shares SET accepted=1 WHERE id=?').run(row.id)
      this.hub.guestChanged({ account: row.guest })
      return [204]
    }
    if (what !== 'devices' || !device || device.length > 128) {
      return [404]
    }
    if (method === 'DELETE') {
      this.db.prepare('DELETE FROM share_devices WHERE share=? AND device=?').run(row.id, device)
      return [204]
    }
    if (method !== 'PUT') {
      return [404]
    }
    const { credentialHash } = ConnectorShareDeviceRequestSchema.parse(input)
    this.db.prepare('DELETE FROM share_devices WHERE share=? AND device=?').run(row.id, device)
    const count = this.db
      .prepare('SELECT count(*) n FROM share_devices WHERE share=?')
      .get(row.id)
    if (Number(count?.n) >= MAX_SHARE_DEVICES) {
      return [429]
    }
    const added = this.db
      .prepare('INSERT OR IGNORE INTO share_devices VALUES(?,?,?)')
      .run(credentialHash, row.id, device)
    return added.changes ? [204] : [409, { error: 'credential_taken' }]
  }
  sweep(now: number) {
    this.db.prepare('DELETE FROM share_offers WHERE at<=?').run(now - DAY)
    this.db
      .prepare('DELETE FROM share_held WHERE at<=?')
      .run(now - CONNECTOR_LIMITS.requestWaitMs)
  }
}
export const shareWait = z.object({
  waitShare: z.string().max(128),
  device: z.string().max(64)
})
