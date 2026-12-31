import { randomBytes } from 'node:crypto'
import {
  CONNECTOR_LIMITS,
  CONNECTOR_PATHS,
  ComputerAskSchema,
  ComputerOpenAnswerSchema,
  ComputerOpenAskSchema,
  ComputerRegisterRequestSchema,
  type ComputerError,
  type ComputerOpenAnswer,
  type ComputerRegisterRequest,
  type SignedComputerAsk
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
  sealKey?: string
  /** Another computer's ask; absent on a phone's. */
  signed?: SignedComputerAsk
  phonePass?: string | undefined
  deviceName?: string | undefined
  expiresAt: number
  answer?: ComputerOpenAnswer
  answered: Set<() => void>
}

type Row = Record<string, unknown>
type Details = Pick<ComputerRegisterRequest, 'installMark' | 'deviceKey' | 'opensToComputers'>

/** The account's rows without the older ones of a computer whose data was wiped: the same mark, on none
 *  that is still running. Marks two running computers share are taken off both. */
function withoutReplaced(rows: Row[], online: (row: Row) => boolean): Row[] {
  const newest = new Map<unknown, Row>()
  const shared = new Set<unknown>()
  for (const row of rows) {
    const first = newest.get(row.mark)
    if (row.mark === null || !first) {
      newest.set(row.mark, row)
    } else if (online(row)) {
      shared.add(row.mark)
    }
    if (row.apart) {
      shared.add(row.mark)
    }
  }
  return rows.flatMap((row) =>
    row.mark === null || shared.has(row.mark)
      ? [{ ...row, mark: null }]
      : newest.get(row.mark) === row
        ? [row]
        : []
  )
}

/** An account's computers, and its signed-in phones' asks to open one. The computer decides. */
export class Computers {
  // Only in memory: an ask lives two minutes, and carries a phone's pass.
  private readonly asks = new Map<string, Ask>()
  constructor(
    private readonly outbox: Outbox,
    private readonly hub: WakeHub,
    private readonly sessions: Pick<Introspection, 'ended'>,
    readonly desktopOpens = false
  ) {
    // Beside the versioned schema: a build from before it refuses a newer version, but ignores this table.
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS computer_sessions(computer TEXT PRIMARY KEY,session TEXT NOT NULL)'
    )
    // apart: another computer with this mark runs too, so the mark no longer tells them apart.
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS computer_details(computer TEXT PRIMARY KEY,mark TEXT,device_key TEXT,opens INTEGER NOT NULL,apart INTEGER NOT NULL)'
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
    const given = ComputerRegisterRequestSchema.parse(input)
    const { name, platform, publicKey, unavailable } = given
    const now = Date.now()
    const before = this.computer(owner)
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
    this.saveDetails(computer, owner[0], before, given)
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
        openRequests: this.waiting(computer)
          .filter((ask) => !ask.signed)
          .map((ask) => ({
            requestId: ask.id,
            accountId: owner[0],
            sessionId: ask.session,
            sealKey: ask.sealKey,
            phonePass: ask.phonePass,
            deviceName: ask.deviceName,
            expiresAt: ask.expiresAt
          })),
        ...(this.desktopOpens
          ? {
              computerAsks: this.waiting(computer).flatMap(({ id, signed, expiresAt }) =>
                signed ? [{ requestId: id, accountId: owner[0], ask: signed, expiresAt }] : []
              )
            }
          : {}),
        removedSessionIds: removed.map(({ session }) => String(session)),
        wake: this.hub.offer
      }
    ]
  }
  private saveDetails(
    computer: string,
    account: string,
    before: Row | undefined,
    details: Details
  ) {
    const mark = details.installMark ?? null
    const known = this.db.prepare('SELECT mark,apart FROM computer_details WHERE computer=?').get(computer)
    // Another one with this mark registered between two registers of this one, so both run. A computer
    // whose data was wiped never registers under its old id again.
    const others = mark
      ? this.db
          .prepare(
            'SELECT d.computer FROM computer_details d JOIN computers c ON c.id=d.computer WHERE c.account=? AND d.mark=? AND c.id!=? AND c.last_active>?'
          )
          .all(account, mark, computer, Number(before?.last_active ?? Infinity))
      : []
    const sameMark = known?.mark === mark
    const apart = others.length > 0 || (sameMark && Boolean(known?.apart))
    this.db
      .prepare(
        'INSERT INTO computer_details VALUES(?,?,?,?,?) ON CONFLICT(computer) DO UPDATE SET mark=excluded.mark,device_key=excluded.device_key,opens=excluded.opens,apart=excluded.apart'
      )
      .run(computer, mark, details.deviceKey ?? null, details.opensToComputers ? 1 : 0, apart ? 1 : 0)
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
    if (given.state === 'opened' && !ask.signed) {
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
        'SELECT c.*,s.session,d.mark,d.device_key,d.opens,d.apart FROM computers c LEFT JOIN computer_sessions s ON s.computer=c.id LEFT JOIN computer_details d ON d.computer=c.id WHERE account=? ORDER BY last_active DESC'
      )
      .all(account)
    const known = all.flatMap(({ session }) => (session === null ? [] : [String(session)]))
    // While the sign-in service can't be asked, none is taken for signed out.
    const ended = new Set(known.length ? await this.sessions.ended(known).catch(() => []) : [])
    const rows = withoutReplaced(
      all.filter(({ session }) => !ended.has(String(session))),
      (row) => this.online(row)
    )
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
          ...(row.mark ? { installMark: row.mark } : {}),
          ...(row.device_key ? { deviceKey: row.device_key } : {}),
          ...(row.opens ? { opensToComputers: true } : {}),
          online: this.online(row),
          lastActiveAt: row.last_active
        }))
      }
    ]
  }
  async open(phone: Identity, computer: string, input: unknown): Promise<Reply> {
    const { sealKey, phonePass, deviceName } = ComputerOpenAskSchema.parse(input)
    const row = await this.signedIn(phone.userId, computer)
    if (!row) {
      return refuse(404, 'unknown_computer')
    }
    // The code is sealed to this key, so it must be the one this sign-in was made with.
    if (phone.deviceKey !== sealKey) {
      return refuse(403, 'wrong_client')
    }
    const waiting = this.waiting(computer)
    const ask = waiting.find((each) => each.session === phone.sessionId && each.sealKey === sealKey)
    if (ask) {
      ask.phonePass = phonePass ?? ask.phonePass
      return this.asked(ask)
    }
    return this.ask(row, phone, { sealKey, phonePass, deviceName })
  }
  /** The same from another computer of the account, whose signature only the computer asked checks. */
  async openFromComputer(from: Identity, computer: string, input: unknown): Promise<Reply> {
    const { ask } = ComputerAskSchema.parse(input)
    const row = await this.signedIn(from.userId, computer)
    if (!row || row.session === from.sessionId) {
      return refuse(404, 'unknown_computer')
    }
    if (!row.opens) {
      return refuse(409, 'computer_outdated')
    }
    for (const older of this.waiting(computer)) {
      if (older.signed && older.session === from.sessionId) {
        this.settle(older, { v: 1, state: 'refused', reason: 'expired' })
      }
    }
    return this.ask(row, from, { signed: ask })
  }
  /** The account's computer, unless its own sign-in ended, as `list` leaves it out. Asked before
   *  anything changes. */
  private async signedIn(account: string, computer: string) {
    const row = this.db
      .prepare(
        'SELECT c.*,s.session,d.opens FROM computers c LEFT JOIN computer_sessions s ON s.computer=c.id LEFT JOIN computer_details d ON d.computer=c.id WHERE id=? AND account=?'
      )
      .get(computer, account)
    return row && (row.session === null || !(await this.sessions.ended([String(row.session)])).length)
      ? row
      : null
  }
  private ask(
    row: Row,
    from: Identity,
    what: Pick<Ask, 'sealKey' | 'phonePass' | 'deviceName' | 'signed'>
  ): Reply {
    const computer = String(row.id)
    if (
      this.waiting(computer).length >= CONNECTOR_LIMITS.maxComputerOpenRequests ||
      this.asks.size >= MAX_ASKS
    ) {
      return [429]
    }
    const ask: Ask = {
      id: id(),
      computer,
      owner: [String(row.account), String(row.machine)],
      session: from.sessionId,
      ...what,
      expiresAt: Date.now() + ASK_MS,
      answered: new Set()
    }
    this.asks.set(ask.id, ask)
    return this.asked(ask)
  }
  private asked(ask: Ask): Reply {
    this.hub.hostChanged(ask.owner)
    return [202, { requestId: ask.id, serverNow: Date.now(), expiresAt: ask.expiresAt }]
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
    this.db.exec('DELETE FROM computer_details WHERE computer NOT IN (SELECT id FROM computers)')
    this.db.prepare('DELETE FROM computer_phones WHERE ended<=?').run(now - 180 * 86400000)
  }
}
export const COMPUTERS_ROOT = CONNECTOR_PATHS.computers
