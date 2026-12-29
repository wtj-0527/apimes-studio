import { randomBytes } from 'node:crypto'
import {
  CONNECTOR_LIMITS,
  CONNECTOR_PATHS,
  ComputerOpenAnswerSchema,
  ComputerOpenAskSchema,
  ComputerRegisterRequestSchema,
  type ComputerError,
  type ComputerOpenAnswer
} from '@apimes-cloud/connector-contract'
import type { Reply } from './github-auth.js'
import type { Identity, Introspection } from './introspection.js'
import type { Outbox, Owner } from './outbox.js'
import type { WakeHub } from './wake.js'

const ASK_MS = 120000
// A finished ask still answers the phone this long.
const KEEP_MS = 60000
const RECENT_MS = 300000
const MAX_ASKS = 5000
const id = () => randomBytes(16).toString('base64url')
const refuse = (status: number, error: ComputerError): Reply => [status, { error }]

type Ask = {
  id: string
  computer: string
  owner: Owner
  session: string
  sealKey: string
  phonePass?: string | undefined
  deviceName?: string | undefined
  expiresAt: number
  answer?: ComputerOpenAnswer
  answered: Set<() => void>
}

/** An account's computers, and its signed-in phones' asks to open one. The computer decides. */
export class Computers {
  // Only in memory: an ask lives two minutes, and carries a phone's pass.
  private readonly asks = new Map<string, Ask>()
  constructor(
    private readonly outbox: Outbox,
    private readonly hub: WakeHub,
    private readonly sessions: Pick<Introspection, 'ended'>
  ) {
    // Beside the versioned schema: a build from before it refuses a newer version, but ignores this table.
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS computer_sessions(computer TEXT PRIMARY KEY,session TEXT NOT NULL)'
    )
  }
  private get db() {
    return this.outbox.db
  }
  private computer(owner: Owner) {
    return this.db
      .prepare('SELECT * FROM computers WHERE account=? AND machine=?')
      .get(...owner)
  }
  private online(row: Record<string, unknown>) {
    const owner: Owner = [String(row.account), String(row.machine)]
    return (
      this.hub.isOnline(owner) ||
      (!this.hub.url && Number(row.last_active) > Date.now() - RECENT_MS)
    )
  }

  async register(owner: Owner, session: string, input: unknown): Promise<Reply> {
    const { name, platform, publicKey, unavailable } = ComputerRegisterRequestSchema.parse(input)
    const now = Date.now()
    this.outbox.transaction(() => {
      // The same computer after its app was reset: its key stays, its machine id doesn't.
      this.db
        .prepare('DELETE FROM computers WHERE account=? AND public_key=? AND machine!=?')
        .run(owner[0], publicKey, owner[1])
      this.db
        .prepare(`INSERT INTO computers VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(account,machine) DO UPDATE SET
 name=excluded.name,platform=excluded.platform,public_key=excluded.public_key,unavailable=excluded.unavailable,last_active=excluded.last_active`)
        .run(id(), ...owner, name, platform, publicKey, unavailable ?? null, now)
      this.db
        .prepare(
          'DELETE FROM computers WHERE id IN (SELECT id FROM computers WHERE account=? ORDER BY last_active DESC LIMIT -1 OFFSET ?)'
        )
        .run(owner[0], CONNECTOR_LIMITS.maxComputers)
    })
    const computer = String(this.computer(owner)?.id)
    this.db
      .prepare(
        'INSERT INTO computer_sessions VALUES(?,?) ON CONFLICT DO UPDATE SET session=excluded.session'
      )
      .run(computer, session)
    // Asked now, so a phone signed out a moment ago is already on the list, and one let back in isn't.
    const phones = this.db
      .prepare('SELECT session FROM computer_phones WHERE computer=? ORDER BY at DESC LIMIT 1000')
      .all(computer)
      .map(({ session }) => String(session))
    const ended = JSON.stringify(await this.sessions.ended(phones))
    this.db
      .prepare(
        'UPDATE computer_phones SET ended=CASE WHEN session IN (SELECT value FROM json_each(?)) THEN coalesce(ended,?) END WHERE computer=?'
      )
      .run(ended, Date.now(), computer)
    const removed = this.db
      .prepare(
        'SELECT session FROM computer_phones WHERE computer=? AND ended IS NOT NULL ORDER BY ended DESC,rowid DESC LIMIT ?'
      )
      .all(computer, CONNECTOR_LIMITS.maxRemovedPhoneSessions)
    return [
      200,
      {
        v: 1,
        serverNow: Date.now(),
        openRequests: this.waiting(computer).map((ask) => ({
          requestId: ask.id,
          accountId: owner[0],
          sessionId: ask.session,
          sealKey: ask.sealKey,
          phonePass: ask.phonePass,
          deviceName: ask.deviceName,
          expiresAt: ask.expiresAt
        })),
        removedSessionIds: removed.map(({ session }) => String(session)),
        wake: this.hub.offer
      }
    ]
  }
  unregister(owner: Owner): Reply {
    const row = this.computer(owner)
    if (row) {
      for (const ask of this.waiting(String(row.id))) {
        this.settle(ask, { v: 1, state: 'refused', reason: 'failed' })
      }
      this.db.prepare('DELETE FROM computers WHERE id=?').run(String(row.id))
    }
    return [204]
  }
  /** The computer's answer to one ask, once. */
  answer(owner: Owner, request: string, input: unknown): Reply {
    const given = ComputerOpenAnswerSchema.parse(input)
    const ask = this.asks.get(request)
    if (!ask || ask.owner[0] !== owner[0] || ask.owner[1] !== owner[1]) {
      return refuse(404, 'unknown_request')
    }
    if (ask.answer || ask.expiresAt <= Date.now()) {
      return refuse(409, 'request_closed')
    }
    if (given.state === 'opened') {
      this.db
        .prepare(
          'INSERT INTO computer_phones VALUES(?,?,?,NULL) ON CONFLICT DO UPDATE SET at=excluded.at'
        )
        .run(ask.computer, ask.session, Date.now())
    }
    this.settle(ask, given)
    return [204]
  }
  private settle(ask: Ask, answer: ComputerOpenAnswer) {
    ask.answer = answer
    ask.phonePass = undefined
    for (const answered of [...ask.answered]) {
      answered()
    }
  }
  private waiting(computer: string) {
    const now = Date.now()
    return [...this.asks.values()].filter(
      (ask) => ask.computer === computer && !ask.answer && ask.expiresAt > now
    )
  }

  /** The account's computers, without those signed out since they last registered. */
  async list(account: string): Promise<Reply> {
    const all = this.db
      .prepare(
        'SELECT c.*,s.session FROM computers c LEFT JOIN computer_sessions s ON s.computer=c.id WHERE account=? ORDER BY last_active DESC'
      )
      .all(account)
    const known = all.flatMap(({ session }) => (session === null ? [] : [String(session)]))
    // While the sign-in service can't be asked, none is taken for signed out.
    const ended = new Set(known.length ? await this.sessions.ended(known).catch(() => []) : [])
    const rows = all.filter(({ session }) => !ended.has(String(session)))
    return [
      200,
      {
        v: 1,
        serverNow: Date.now(),
        computers: rows.map((row) => ({
          computerId: row.id,
          name: row.name,
          platform: row.platform,
          publicKey: row.public_key,
          ...(row.unavailable ? { unavailable: row.unavailable } : {}),
          online: this.online(row),
          lastActiveAt: row.last_active
        }))
      }
    ]
  }
  async open(phone: Identity, computer: string, input: unknown): Promise<Reply> {
    const { sealKey, phonePass, deviceName } = ComputerOpenAskSchema.parse(input)
    const row = this.db
      .prepare(
        'SELECT c.*,s.session FROM computers c LEFT JOIN computer_sessions s ON s.computer=c.id WHERE id=? AND account=?'
      )
      .get(computer, phone.userId)
    // Its own sign-in ended, as `list` leaves it out; asked first, so nothing changes while it waits.
    if (!row || (row.session !== null && (await this.sessions.ended([String(row.session)])).length)) {
      return refuse(404, 'unknown_computer')
    }
    // The code is sealed to this key, so it must be the one this sign-in was made with.
    if (phone.deviceKey !== sealKey) {
      return refuse(403, 'wrong_client')
    }
    const now = Date.now()
    const waiting = this.waiting(computer)
    let ask = waiting.find((each) => each.session === phone.sessionId && each.sealKey === sealKey)
    if (ask) {
      ask.phonePass = phonePass ?? ask.phonePass
    } else {
      if (
        waiting.length >= CONNECTOR_LIMITS.maxComputerOpenRequests ||
        this.asks.size >= MAX_ASKS
      ) {
        return [429]
      }
      ask = {
        id: id(),
        computer,
        owner: [String(row.account), String(row.machine)],
        session: phone.sessionId,
        sealKey,
        phonePass,
        deviceName,
        expiresAt: now + ASK_MS,
        answered: new Set()
      }
      this.asks.set(ask.id, ask)
    }
    this.hub.hostChanged(ask.owner)
    return [202, { requestId: ask.id, serverNow: now, expiresAt: ask.expiresAt }]
  }
  /** What became of the phone's own ask. */
  state(phone: Identity, request: string): Reply {
    const ask = this.askOf(phone, request)
    if (!ask) {
      return refuse(404, 'unknown_request')
    }
    if (ask.answer) {
      return [200, ask.answer]
    }
    return [
      200,
      ask.expiresAt > Date.now()
        ? { v: 1, state: 'waiting' }
        : { v: 1, state: 'refused', reason: 'expired' }
    ]
  }
  private askOf(phone: Identity, request: string) {
    const ask = this.asks.get(request)
    return ask?.owner[0] === phone.userId && ask.session === phone.sessionId ? ask : undefined
  }
  /** Calls `done` when the phone's ask is answered; null once there is nothing to wait for. */
  onAnswer(phone: Identity, request: string, done: () => void) {
    const ask = this.askOf(phone, request)
    if (!ask || ask.answer || ask.expiresAt <= Date.now()) {
      return null
    }
    ask.answered.add(done)
    return () => ask.answered.delete(done)
  }

  private phones(computer: string) {
    return this.db
      .prepare('SELECT session FROM computer_phones WHERE computer=? AND ended IS NULL')
      .all(computer)
      .map(({ session }) => String(session))
  }
  /** The phones' sign-ins to keep asking about: those that opened a computer that is on now. */
  watched(): string[] {
    return this.db
      .prepare('SELECT DISTINCT c.id,c.account,c.machine,c.last_active FROM computers c JOIN computer_phones p ON p.computer=c.id WHERE p.ended IS NULL')
      .all()
      .filter((row) => this.online(row))
      .flatMap((row) => this.phones(String(row.id)))
  }
  /** Tells each computer these sign-ins opened that they ended, so it cuts them off. */
  markEnded(sessions: readonly string[]) {
    for (const session of sessions) {
      const rows = this.db
        .prepare(
          'UPDATE computer_phones SET ended=? WHERE session=? AND ended IS NULL RETURNING computer'
        )
        .all(Date.now(), session)
      for (const { computer } of rows) {
        const row = this.db.prepare('SELECT account,machine FROM computers WHERE id=?').get(computer!)
        if (row) {
          this.hub.hostChanged([String(row.account), String(row.machine)])
        }
      }
    }
  }
  sweep(now: number) {
    for (const [key, ask] of this.asks) {
      if (ask.expiresAt + KEEP_MS <= now) {
        this.asks.delete(key)
      }
    }
    this.db.exec('DELETE FROM computer_sessions WHERE computer NOT IN (SELECT id FROM computers)')
    this.db.prepare('DELETE FROM computer_phones WHERE ended<=?').run(now - 180 * 86400000)
  }
}
export const COMPUTERS_ROOT = CONNECTOR_PATHS.computers
