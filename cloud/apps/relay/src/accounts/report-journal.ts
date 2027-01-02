import { writer } from '../forwarder/registry-writer.js'
import { recordTotals, totalsDigest } from './relay-ledger.js'
import { join } from 'node:path'
import { readdirSync, lstatSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { claimReportVolume } from './report-volume.js'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { RelayConfig } from '../config.js'
import type { ForwardingConfig } from '../forwarder/forwarding-config.js'

const identity = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/)
export const envelope = z.strictObject({
  version: z.literal(1),
  cell: identity,
  generation: identity,
  sequence: z.number().int().positive(),
  payload: z.string()
})
export type Batch = z.infer<typeof envelope>
export type Endpoint = { boot?: string; url: string; secret: string; cell: string }
const digest = (batch: Batch) => createHash('sha256').update(batch.payload).digest('hex')

type ReceivePolicy = (policy: Record<string, unknown>) => void

export async function exchange(
  api: Endpoint,
  signal: AbortSignal,
  action: 'capabilities' | 'batch' | 'policy',
  body?: object,
  current = false,
  receivePolicy?: ReceivePolicy,
  online?: string
) {
  const response = await fetch(`${api.url.replace(/\/$/, '')}/${action}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(api.boot ? { 'x-relay-writer': api.boot } : {}),
      'x-relay-cell': api.cell,
      ...(online ? { 'x-relay-online': online } : {}),
      ...(current ? { 'x-relay-current': '1' } : {}),
      ...(receivePolicy ? { 'x-relay-include-policy': '1' } : {}),
      'content-type': 'application/json',
      authorization: `Bearer ${api.secret}`
    },
    body: body && JSON.stringify(body),
    redirect: 'error',
    signal
  })
  if (response.status !== 200) {
    if (receivePolicy && response.status === 503) {
      const result = z
        .object({ policy: z.record(z.string(), z.unknown()) })
        .safeParse(await response.json().catch(() => null))
      if (result.success) {
        receivePolicy(result.data.policy)
      }
    } else {
      await response.body?.cancel()
    }
    throw new Error(`${action} status ${response.status}`)
  }
  const answer = z.record(z.string(), z.unknown()).parse(await response.json())
  if (action === 'capabilities' && (answer.version !== 1 || answer.cell !== api.cell)) {
    throw new Error('batch protocol unavailable')
  }
  return answer
}

export async function deliver(
  api: Endpoint,
  signal: AbortSignal,
  batch: Batch,
  current = false,
  receivePolicy?: ReceivePolicy,
  online?: string
) {
  const receipt = await exchange(api, signal, 'batch', batch, current, receivePolicy, online)
  if (
    receipt.version !== 1 ||
    receipt.cell !== batch.cell ||
    receipt.generation !== batch.generation ||
    receipt.sequence !== batch.sequence ||
    receipt.sha256 !== digest(batch) ||
    !z.iso.date().safeParse(receipt.day).success
  ) {
    throw new Error('invalid batch receipt')
  }
  if (receivePolicy && 'policy' in receipt) {
    const { policy, ...proof } = receipt
    const parsed = z.record(z.string(), z.unknown()).safeParse(policy)
    if (parsed.success) {
      receivePolicy(parsed.data)
    }
    return proof
  }
  return receipt
}

export class ReportJournal {
  schedulerUrl?: string
  directory?: string
  readonly peers = new Map<string, ReportJournal>()
  readonly disabledPeers = new Set<string>()
  private readonly db: DatabaseSync
  readonly generation: string
  inFlight = false
  paused = false
  sealed = false
  confirmedEmpty = false
  pauseEpoch = 0
  requests = 0
  bridges = 0

  constructor(
    path: string | DatabaseSync,
    readonly api: Endpoint,
    readonly admin: string,
    readonly peer?: Endpoint,
    readonly topology: ForwardingConfig['side'] | 'standalone' = 'standalone'
  ) {
    this.db = typeof path === 'string' ? new DatabaseSync(path) : path
    this.db.exec(`
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS relay_totals(user_id INTEGER PRIMARY KEY, bytes INTEGER NOT NULL, desktop_bytes INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS maintenance(id INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS sender(id INTEGER PRIMARY KEY, cell TEXT, generation TEXT, receipt TEXT);
      CREATE TABLE IF NOT EXISTS queue(sequence INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT, bytes INTEGER);
      CREATE TABLE IF NOT EXISTS desktop_tail(user_id TEXT PRIMARY KEY, granted INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS inbound(id INTEGER PRIMARY KEY, body TEXT, receipt TEXT, confirmed INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS peer_notes(name TEXT PRIMARY KEY, value TEXT NOT NULL);
    `)
    this.db.prepare('INSERT OR IGNORE INTO sender VALUES(1,?,?,NULL)').run(api.cell, randomUUID())
    const state = this.db.prepare('SELECT * FROM sender WHERE id=1').get()!
    if (state.cell !== api.cell || (!peer && this.hasPendingPeer())) {
      throw new Error('report journal configuration changed')
    }
    this.generation = identity.parse(state.generation)
    if (topology === 'forwarder') {
      this.api.boot = randomUUID()
    }
    this.paused = !!this.db.prepare('SELECT 1 FROM maintenance').get()
    this.sealed = this.remotePause && !!this.db.prepare("SELECT 1 FROM peer_notes WHERE name='sealed'").get()
    this.confirmedEmpty = this.sealed
  }

  acceptsWriter(boot: string, now: number, claim = false) {
    return writer(this.db, boot, now, claim)
  }
  hasWriter() {
    return Boolean(this.db.prepare("SELECT 1 FROM peer_notes WHERE name='writer'").get())
  }
  readRegistry() {
    const row = this.db.prepare("SELECT value FROM peer_notes WHERE name='registry'").get()
    return row && JSON.parse(String(row.value))
  }
  saveRegistry(policy: object) {
    const raw = JSON.stringify(policy)
    this.db
      .prepare(
        "INSERT INTO peer_notes VALUES('registry',?) ON CONFLICT(name) DO UPDATE SET value=excluded.value WHERE value<>excluded.value"
      )
      .run(raw)
  }
  get remotePause() {
    return !!this.db.prepare('SELECT 1 FROM maintenance WHERE id=2').get()
  }
  maintain(pause: boolean) {
    if (pause === this.remotePause || (this.paused && !this.remotePause)) {
      return
    }
    this.db.exec(
      pause
        ? 'INSERT INTO maintenance VALUES(2)'
        : "BEGIN IMMEDIATE; DELETE FROM maintenance WHERE id=2; DELETE FROM peer_notes WHERE name='sealed'; COMMIT"
    )
    this.paused = pause
    this.confirmedEmpty = false
    this.sealed = false
    this.pauseEpoch++
    this.proof = undefined
  }

  setPaused(paused: boolean) {
    this.db.exec(paused ? 'INSERT OR IGNORE INTO maintenance VALUES(1)' : 'DELETE FROM maintenance')
    this.paused = paused
    this.confirmedEmpty = false
    this.sealed = false
    this.pauseEpoch++
  }

  close() {
    for (const peer of this.peers.values()) {
      if (peer !== this) {
        peer.close()
      }
    }
    this.db.close()
  }

  enqueue(payload: string, bytes: number) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const sequence = Number(
        this.db.prepare('INSERT INTO queue(payload,bytes) VALUES(?,?)').run(payload, bytes).lastInsertRowid
      )
      if (this.topology === 'forwarder') {
        recordTotals(this.db, payload)
      }
      this.db.exec('COMMIT')
      return sequence
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  ready?: () => boolean
  private proof?: string
  evidence() {
    const state = this.status()
    if (this.ready?.()) {
      if (!this.sealed) {
        this.db.exec("INSERT OR REPLACE INTO peer_notes VALUES('sealed','1')")
      }
      this.sealed = true
      this.proof ??= totalsDigest(this.db)
      return {
        boot: this.api.boot,
        generation: this.generation,
        sealed: true,
        digest: this.proof,
        receipt: state.receipt
      }
    }
    this.proof = undefined
    return { boot: this.api.boot, generation: this.generation, sealed: false }
  }

  async send(signal: AbortSignal, current: number, receivePolicy?: ReceivePolicy) {
    await exchange(this.api, signal, 'capabilities')
    // Limit catch-up work per tick, leaving later batches on disk.
    for (let i = 0; i < 3; i++) {
      const next = this.db.prepare('SELECT sequence,payload FROM queue ORDER BY sequence LIMIT 1').get()
      if (!next) {
        break
      }
      const batch = envelope.parse({
        version: 1,
        cell: this.api.cell,
        generation: this.generation,
        ...next
      })
      const latest = batch.sequence === current
      const receipt = await deliver(this.api, signal, batch, latest, latest ? receivePolicy : undefined)
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.db.prepare('UPDATE sender SET receipt=? WHERE id=1').run(JSON.stringify(receipt))
        this.db.prepare('DELETE FROM queue WHERE sequence=?').run(batch.sequence)
        this.db.exec('COMMIT')
      } catch (error) {
        this.db.exec('ROLLBACK')
        throw error
      }
    }
  }

  rememberDesktop(userId: string) {
    this.db.prepare('INSERT OR REPLACE INTO desktop_tail VALUES(?,?)').run(userId, Date.now())
  }

  desktopTailCurrent(userId: string, now: number) {
    const at = this.db.prepare('SELECT granted FROM desktop_tail WHERE user_id=?').get(userId)?.granted
    return typeof at === 'number' && at <= now && now - at <= 300000
  }

  desktopUsers() {
    return new Set(
      this.db
        .prepare('SELECT user_id FROM desktop_tail')
        .all()
        .map((row) => String(row.user_id))
    )
  }

  // Allow the 30s lease and a report already in flight to finish before retiring a grant.
  settleDesktops(active: Set<string>, arrivedAt: number) {
    this.db
      .prepare('DELETE FROM desktop_tail WHERE granted<=? AND user_id NOT IN (SELECT value FROM json_each(?))')
      .run(arrivedAt - 45_000, JSON.stringify([...active]))
  }

  confirmPeer(receipt: unknown) {
    const updated = this.db.prepare('UPDATE inbound SET confirmed=1 WHERE receipt=?').run(JSON.stringify(receipt))
    if (!updated.changes) {
      throw new Error('unexpected peer receipt')
    }
  }

  hasPendingPeer() {
    return !!this.db
      .prepare('SELECT 1 FROM inbound WHERE confirmed=0 UNION ALL SELECT 1 FROM desktop_tail LIMIT 1')
      .get()
  }

  /** What the other relay's last batch and links still leave open. */
  peerOwed(): { payload?: string; desktops: string[] } {
    const open = this.db.prepare('SELECT body FROM inbound WHERE confirmed=0 AND receipt IS NULL').get()
    return {
      payload: open && envelope.parse(JSON.parse(String(open.body))).payload,
      desktops: [...this.desktopUsers()]
    }
  }

  /** It is no longer used: nothing it owes holds a stop back, and another one may take its place. */
  forgetPeer() {
    if (this.hasPendingPeer()) {
      this.db.exec('UPDATE inbound SET confirmed=1; DELETE FROM desktop_tail')
    }
    if (this.db.prepare('SELECT 1 FROM inbound').get()) {
      this.db.exec("INSERT OR REPLACE INTO peer_notes VALUES('replaceable','1')")
    }
  }

  /** True the first time this batch is refused; the other relay keeps sending the same one. */
  refusePeer(batch: Batch): boolean {
    const name = `${batch.generation} ${batch.sequence}`
    const known = this.db.prepare("SELECT value FROM peer_notes WHERE name='refused'").get()
    if (known?.value === name) {
      return false
    }
    this.db.prepare("INSERT OR REPLACE INTO peer_notes VALUES('refused',?)").run(name)
    return true
  }

  private replaceable() {
    return !!this.db.prepare("SELECT 1 FROM peer_notes WHERE name='replaceable'").get()
  }

  // Pin authorization across placement changes until the sender receives the same receipt.
  async forward(batch: Batch, authorized: boolean, signal: AbortSignal, counted: () => void, online?: string) {
    if (!this.peer || batch.cell !== this.peer.cell) {
      throw new Error('wrong cell')
    }
    const body = JSON.stringify(batch)
    const last = this.db.prepare('SELECT * FROM inbound WHERE id=1').get()
    if (last?.body === body && typeof last.receipt === 'string') {
      return JSON.parse(last.receipt)
    }
    if (last?.body !== body) {
      const previous = last && envelope.parse(JSON.parse(String(last.body)))
      const successor = batch.sequence === 1 && previous?.generation !== batch.generation && this.replaceable()
      if (!authorized || (last && !last.receipt && !successor)) {
        throw new Error('unconfirmed or unauthorized')
      }
      if (previous && !successor) {
        if (previous.generation !== batch.generation || previous.sequence + 1 !== batch.sequence) {
          throw new Error('unexpected sequence')
        }
      } else if (batch.sequence !== 1) {
        throw new Error('missing prior batch')
      }
      this.db.prepare('INSERT OR REPLACE INTO inbound VALUES(1,?,NULL,0)').run(body)
      this.db.exec("DELETE FROM peer_notes WHERE name='replaceable'")
    }
    const receipt = await deliver(this.peer, signal, batch, online !== undefined, undefined, online)
    counted()
    this.db.prepare('UPDATE inbound SET receipt=? WHERE id=1 AND body=?').run(JSON.stringify(receipt), body)
    return receipt
  }

  private statusReceipt() {
    const raw = this.db.prepare('SELECT receipt FROM inbound WHERE id=1').get()?.receipt
    return raw && JSON.parse(String(raw))
  }
  status() {
    const queue = this.db.prepare('SELECT count(*) AS batches,coalesce(sum(bytes),0) AS bytes FROM queue').get()!
    const inbound = this.db.prepare('SELECT receipt FROM inbound WHERE id=1').get()
    const last = this.db.prepare('SELECT receipt FROM sender WHERE id=1').get()!
    return {
      peerReceipt: inbound?.receipt && JSON.parse(String(inbound.receipt)),
      batches: Number(queue.batches),
      bytes: Number(queue.bytes),
      receipt: last.receipt && JSON.parse(String(last.receipt)),
      ...(this.peers.size
        ? {
            peers: Object.fromEntries(
              [...this.peers].map(([id, j]) => [
                id,
                { disabled: this.disabledPeers.has(id), pending: j.hasPendingPeer(), receipt: j.statusReceipt() }
              ])
            )
          }
        : {}),
      pendingPeer: this.hasPendingPeer() || [...this.peers.values()].some((j) => j.hasPendingPeer()),
      reporting: this.inFlight,
      requests: this.requests,
      bridges: this.bridges,
      paused: this.paused,
      sealed: this.sealed,
      confirmedEmpty: this.confirmedEmpty
    }
  }
}

export function openReportJournal(
  config: RelayConfig,
  setup: ForwardingConfig | undefined,
  env: NodeJS.ProcessEnv,
  initialize = false
) {
  const enabled = env.APIMES_STUDIO_RELAY_BATCH_V1
  const dir = env.APIMES_STUDIO_RELAY_JOURNAL_DIR || config.dataDir
  const cell = setup?.side === 'forwarder' ? (setup.cell ?? 'hk') : config.cellId
  if (!enabled || enabled === '0') {
    claimReportVolume(dir, cell, env, initialize)
    return undefined
  }
  identity.parse(cell)
  const api = config.accountReport
  if (enabled !== '1' || config.role !== 'combined' || !api) {
    throw new Error('batch reporting requires a combined relay with reporting')
  }
  const secret = z.string().min(16)
  const admin = secret.parse(env.APIMES_STUDIO_RELAY_MAINTENANCE_SECRET)
  const own = setup?.side === 'forwarder' ? api.secret : secret.parse(env.APIMES_STUDIO_RELAY_BATCH_SECRET)
  const peerSecret =
    setup?.side === 'scheduler'
      ? setup.nodes
        ? setup.nodes.find((n) => n.id === 'hk')?.batch
        : env.APIMES_STUDIO_RELAY_HK_BATCH_SECRET
      : undefined
  const peer = peerSecret ? { url: api.url, cell: 'hk', secret: secret.parse(peerSecret) } : undefined
  const keys = [
    admin,
    own,
    ...(setup?.side === 'forwarder' ? [] : [api.secret]),
    ...(peer && !setup?.nodes ? [peer.secret] : []),
    ...(setup?.nodes
      ? setup.nodes.flatMap((n) => [n.key, n.batch, ...(n.previous ? [n.previous.key] : [])])
      : setup?.side === 'scheduler'
        ? [setup.key]
        : [])
  ]
  if (new Set(keys).size !== keys.length || peer?.cell === cell) {
    throw new Error('duplicate reporting credentials or cell')
  }
  if (setup?.nodes && setup.nodes.some((n) => n.url === config.cellUrl)) {
    throw new Error('node cannot be the scheduler')
  }
  if (setup?.side !== 'forwarder') {
    const expected = new Set(setup?.nodes?.map((n) => n.id))
    for (const file of readdirSync(dir)) {
      const id = /^inbound-([a-z][a-z0-9]{0,30})\.sqlite$/.exec(file)?.[1]
      if (!id) {
        continue
      }
      const filename = join(dir, file)
      const stat = lstatSync(filename)
      if (!stat.isFile() || stat.nlink !== 1) {
        throw new Error('invalid node journal')
      }
      if (expected.has(id)) {
        continue
      }
      const db = new DatabaseSync(filename, { readOnly: true })
      try {
        if (
          db.prepare('SELECT 1 FROM inbound WHERE confirmed=0 UNION ALL SELECT 1 FROM desktop_tail LIMIT 1').get()
        ) {
          throw new Error('removed node still has pending reports')
        }
      } finally {
        db.close()
      }
    }
  }
  const path = claimReportVolume(dir, cell, env, initialize)!
  if (setup?.nodes?.some((n) => n.id === cell)) {
    throw new Error('duplicate relay cell')
  }
  const journal = new ReportJournal(path, { url: api.url, secret: own, cell }, admin, peer, setup?.side)
  journal.schedulerUrl = config.cellUrl
  journal.directory = dir
  for (const node of setup?.nodes ?? []) {
    journal.peers.set(
      node.id,
      node.id === 'hk'
        ? journal
        : new ReportJournal(
            join(dir, `inbound-${node.id}.sqlite`),
            journal.api,
            admin,
            { cell: node.id, url: api.url, secret: node.batch },
            'scheduler'
          )
    )
  }
  return journal
}
