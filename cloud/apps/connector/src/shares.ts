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
  type ConnectorHelloRequest,
  type ConnectorShareError,
  type ShareHeldMessage
} from '@apimes-cloud/connector-contract'
import type { Reply } from './github-auth.js'
import type { Outbox, Owner } from './outbox.js'
import { ASKING, cardOf, FAIR, isTheirs, type Card, type Guest, type Row } from './share-rows.js'
import type { WakeHub } from './wake.js'

const DAY = 86400000
const MAX_WAITING_MESSAGES = 50
const MAX_WAITING_BYTES = 20 * 1024 * 1024
const MAX_WAITING_ACCEPTS = 20
const MAX_SHARE_DEVICES = 20
// One person's devices on all an owner shares with them, each counted once per share: as many
// places as they take of the owner's on the relay.
const MAX_PERSON_DEVICES = 10
const MAX_PENDING_PER_PERSON = 20
const MAX_SHARES_PER_PERSON = 100
const MAX_LISTED = 200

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
      .prepare('UPDATE hosts SET sharing=? WHERE account=? AND machine=?')
      .run(Number(on), ...owner)
    if (!on) {
      return
    }
    if (!hello.bots) {
      this.db.prepare('UPDATE shares SET card=NULL WHERE account=? AND machine=?').run(...owner)
      return
    }
    // Kept with each share, so reading a list never parses a whole hello.
    const listed = new Map(
      hello.bots.flatMap((bot) => {
        const card: Card = {
          botName: bot.name,
          ownerName: (hello.ownerName || ownerName || hello.hostName).slice(
            0,
            CONNECTOR_LIMITS.maxDisplayTextLength
          ),
          botPurpose: bot.botPurpose,
          agentCard: bot.agentCard,
          hostKey: hello.hostKey
        }
        return (bot.sharedWith ?? []).map((entry) => [entry.shareId, { bot: bot.id, entry, card }] as const)
      })
    )
    const counts = new Map<string, number>()
    const people = new Set<string>()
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
        continue
      }
      const card = JSON.stringify({ ...now.card, invited: !('accountId' in now.entry) })
      // Lost with an earlier row; one already known never changes.
      if (row.email === null && now.entry.email) {
        row.email = now.entry.email
        this.db.prepare('UPDATE shares SET email=? WHERE id=?').run(row.email, row.id)
        this.hub.guestChanged({ account: row.guest, email: row.email })
      }
      this.db.prepare('UPDATE shares SET card=? WHERE id=? AND card IS NOT ?').run(card, row.id, card)
      if (!row.declined) {
        counts.set(row.bot, (counts.get(row.bot) ?? 0) + 1)
        people.add(`${row.bot}:${row.email}`).add(`${row.bot}:${row.guest}`)
        this.announce({ ...row, card })
      }
    }
    for (const [id, { bot, entry, card }] of listed) {
      const guest = 'accountId' in entry ? entry.accountId : null
      const taken = this.row(id)
      const known = guest && (taken?.guest ?? guest) === guest ? taken?.email : null
      const email = known ?? entry.email ?? null
      if (guest === owner[0] || (taken && taken.account !== owner[0])) {
        continue
      }
      if (taken && taken.machine === owner[1]) {
        continue
      }
      const person = [email, guest].flatMap((key) => (key ? [`${bot}:${key}`] : []))
      const held = this.db
        .prepare(
          'SELECT count(*) shares,coalesce(sum(accepted=0),0) pending FROM shares WHERE account=? AND declined=0 AND id!=? AND (email=? OR guest=?)'
        )
        .get(owner[0], id, email, guest)
      if (
        person.some((key) => people.has(key)) ||
        (counts.get(bot) ?? 0) >= this.maxPerBot ||
        Number(held?.pending) >= MAX_PENDING_PER_PERSON ||
        Number(held?.shares) >= MAX_SHARES_PER_PERSON
      ) {
        this.outbox.metrics?.inc('shares_over_limit_total')
        continue
      }
      // The same account's bot moved to another of its computers: the share follows it.
      if (taken) {
        this.remove(taken)
      }
      counts.set(bot, (counts.get(bot) ?? 0) + 1)
      person.forEach((key) => people.add(key))
      this.db
        .prepare(
          'INSERT INTO shares(id,account,machine,bot,email,guest,declined,card) VALUES(?,?,?,?,?,?,?,?)'
        )
        .run(
          id,
          ...owner,
          bot,
          email,
          guest,
          taken?.declined ?? 0,
          JSON.stringify({ ...card, invited: guest === null })
        )
      this.hub.guestChanged({ account: guest, email })
    }
  }
  /**
   * Tells a host that still lists the email who took the invite, before anything of theirs that
   * waits: the last word on it may have expired while the host was away. False when it can't.
   */
  private announce(row: Row): boolean {
    if (!row.guest || !row.email || !cardOf(row)?.invited) {
      return true
    }
    const now = Date.now()
    const told = this.db
      .prepare(
        "SELECT rowid,state FROM deliveries WHERE lane=? AND expires>? AND json_extract(body,'$.kind')='share_resolved'"
      )
      .get(row.id, now)
    if (told) {
      const expires = now + CONNECTOR_LIMITS.requestWaitMs
      this.db
        .prepare(
          "UPDATE deliveries SET expires=?,body=json_set(body,'$.expiresAt',?) WHERE rowid=? AND state!='done'"
        )
        .run(expires, expires, told.rowid!)
      return true
    }
    const waiting = this.db
      .prepare("SELECT rowid FROM deliveries WHERE lane=? AND state!='done' ORDER BY rowid")
      .all(row.id)
    const fields = { kind: 'share_resolved', email: row.email, accountId: row.guest }
    if (!this.send(row, { ...fields, ...(row.guest_name ? { name: row.guest_name } : {}) })) {
      return false
    }
    // A lane is handed out by rowid.
    const later = this.db.prepare(
      'UPDATE deliveries SET rowid=(SELECT max(rowid)+1 FROM deliveries) WHERE rowid=?'
    )
    for (const { rowid } of waiting) {
      later.run(rowid!)
    }
    return true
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
  /** What the host shares, while it does and its owner's plan runs. */
  private hostOf(row: Row): Card | null {
    const on = this.db
      .prepare('SELECT 1 FROM hosts WHERE account=? AND machine=? AND sharing=1')
      .get(row.account, row.machine)
    return on && !this.outbox.lapsed(row.account, Date.now()) ? cardOf(row) : null
  }

  /** What is shared with the caller; an invite to their verified email becomes theirs here. */
  mine(guest: Guest): Reply {
    if (!guest.email) {
      return [200, { v: 1, shares: [] }]
    }
    const { email } = guest
    const invited = this.db
      .prepare(
        `SELECT s.* FROM shares s JOIN hosts h USING(account,machine) WHERE s.guest IS NULL AND s.email=? AND s.account!=? AND h.sharing=1 ORDER BY ${FAIR},s.rowid LIMIT ?`
      )
      .all(email, guest.account, MAX_LISTED) as Row[]
    const name = guest.name?.trim().slice(0, CONNECTOR_LIMITS.maxDisplayTextLength) || null
    for (const row of invited) {
      if (this.announce({ ...row, guest: guest.account, guest_name: name })) {
        this.db
          .prepare('UPDATE shares SET guest=?,guest_name=? WHERE id=?')
          .run(guest.account, name, row.id)
      }
    }
    const now = Date.now()
    const rows = this.db
      .prepare(
        `SELECT s.* FROM shares s JOIN hosts h USING(account,machine) WHERE s.guest=? AND s.email=? AND s.declined=0 AND s.card IS NOT NULL AND h.sharing=1 ORDER BY s.accepted DESC,${FAIR},s.rowid LIMIT ?`
      )
      .all(guest.account, email, MAX_LISTED) as Row[]
    const shares = rows.flatMap((row) => {
      const card = cardOf(row)
      if (!card) {
        return []
      }
      const { invited: _invited, ...shown } = card
      const offers = this.db
        .prepare(
          'SELECT device_key devicePublicKey,sealed sealedOffer FROM share_offers WHERE share=? AND at>?'
        )
        .all(row.id, now - DAY)
      return [
        {
          ...shown,
          shareId: row.id,
          botId: row.bot,
          hostOnline:
            this.hub.isOnline([row.account, row.machine]) && !this.outbox.lapsed(row.account, now),
          state: row.accepted ? 'ready' : 'needs-accept',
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
          'SELECT 1 FROM share_offers o JOIN shares s ON s.id=o.share WHERE s.id=? AND s.guest=? AND s.email=? AND o.device_key=?'
        )
        .get(share, guest.account, guest.email, device)
    )
  }

  /** The caller's own part of a share: accept, decline, or a message for a host that is away. */
  act(guest: Guest, share: string, verb: string, input: unknown): Reply {
    if (!guest.email) {
      return refuse(403, 'email_not_verified')
    }
    const row = this.row(share)
    if (!row || !isTheirs(row, guest)) {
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
      const { known, n } = this.db
        .prepare(
          'SELECT coalesce(max(s.id=? AND k.device_key=?),0) known,count(*) n FROM share_keys k JOIN shares s ON s.id=k.share WHERE s.account=? AND s.guest=?'
        )
        .get(row.id, devicePublicKey, row.account, row.guest) as { known: number; n: number }
      if (!known && n >= MAX_PERSON_DEVICES) {
        return refuse(409, 'share_device_limit')
      }
      if (!this.announce(row)) {
        return [503]
      }
      const fields = { kind: 'share_accept', accountId: row.guest, devicePublicKey, sealKey }
      if (!this.send(row, { ...fields, ...(deviceName ? { deviceName } : {}) })) {
        return [503]
      }
      this.db.prepare('INSERT OR IGNORE INTO share_keys(share,device_key) VALUES(?,?)').run(row.id, devicePublicKey)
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
      if (!this.announce(row) || !this.send(row, { kind: 'share_declined', accountId: row.guest })) {
        return [503]
      }
      this.db.prepare('UPDATE shares SET declined=1,accepted=0 WHERE id=?').run(row.id)
      this.db.prepare('DELETE FROM share_offers WHERE share=?').run(row.id)
      this.db.prepare('DELETE FROM share_devices WHERE share=?').run(row.id)
      this.db.prepare('DELETE FROM share_keys WHERE share=?').run(row.id)
      this.db
        .prepare(
          "DELETE FROM deliveries WHERE lane=? AND state='queued' AND json_extract(body,'$.kind') IN ('share_accept','share_send')"
        )
        .run(row.id)
      this.hub.guestChanged({ account: row.guest, email: row.email })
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
    if (!this.announce(row)) {
      return [503]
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

  /** Whether this credential is one a host gave a phone for this share. */
  takes(credential: string, share: string) {
    const hash = createHash('sha256').update(credential).digest('base64url')
    return Boolean(
      this.db.prepare('SELECT 1 FROM share_devices WHERE hash=? AND share=?').get(hash, share)
    )
  }
  /** A teammate's phone, by the credential its host gave it: only this share's messages. */
  phone(credential: string, share: string, method: string, input: unknown): Reply {
    const row = this.takes(credential, share) && this.row(share)
    if (!row || row.declined || !row.guest) {
      return unknown
    }
    return method === 'POST'
      ? this.hold(row, input)
      : [200, { v: 1, held: this.held(share) }]
  }

  /** The teammate behind each of these shares the host has now, and whether the share runs. */
  permitted(owner: Owner, ids: readonly string[]) {
    return ids.flatMap((shareId) => {
      const row = this.row(shareId)
      return row?.guest && row.account === owner[0] && row.machine === owner[1]
        ? [{ shareId, guest: row.guest, on: !row.declined && this.hostOf(row) !== null }]
        : []
    })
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
      // Only for a device that asked, so a host can't mark its own invites accepted.
      const asked = this.db
        .prepare('UPDATE share_keys SET offered=1 WHERE share=? AND device_key=?')
        .run(row.id, devicePublicKey)
      if (asked.changes) {
        this.db.prepare('UPDATE shares SET accepted=1 WHERE id=?').run(row.id)
      }
      this.hub.guestChanged({ account: row.guest, email: row.email })
      return [204]
    }
    if (what !== 'devices' || !device || device.length > 128) {
      return [404]
    }
    if (method === 'DELETE') {
      this.db.prepare('DELETE FROM share_devices WHERE share=? AND device=?').run(row.id, device)
      // Or one that accepted, named by its key: its place is free, unless it is asking again.
      this.db
        .prepare(`DELETE FROM share_keys WHERE share=? AND device_key=? AND NOT ${ASKING}`)
        .run(row.id, device, Date.now())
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
    // Asked, and never let in.
    this.db.prepare(`DELETE FROM share_keys WHERE offered=0 AND NOT ${ASKING}`).run(now)
    this.db
      .prepare('DELETE FROM share_held WHERE at<=?')
      .run(now - CONNECTOR_LIMITS.requestWaitMs)
  }
}
export const shareWait = z.object({
  waitShare: z.string().max(128),
  device: z.string().max(64)
})
