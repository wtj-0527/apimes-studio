import { exchange, envelope, type ReportJournal } from '../accounts/report-journal.js'
import { z } from 'zod'
import type { RelayConfig } from '../config.js'
import {
  hashCredential,
  INVITE_BUSY,
  RelayStoreError,
  type RelayCredentialStore
} from '../credentials/credential-store.js'
import {
  FORWARDER_CELL_ID,
  FORWARDER_PATH,
  FORWARDER_REQUESTS,
  ForwarderBatchSchema,
  ForwarderUsageSchema,
  type AdmitAnswer,
  type ForwarderOp,
  type ForwarderRequest,
  type ForwarderUsage,
  type HeartbeatAnswer
} from './forwarder-protocol.js'
import { ForwardedLinks } from './forwarded-links.js'
import type { ForwarderKeys } from './forwarder-keys.js'
import { ForwarderLimits } from './forwarder-limits.js'
import type { RelayRoute } from './relay-route.js'
import type { SchedulerAssignments } from './scheduler-assignments.js'

const MAX_BODY_BYTES = 1024 * 1024
const SITE_TIMEOUT_MS = 9_000
const MAX_MOVED = 20_000
const BODY_MS = 10_000
// Twice what any relay asks for: a date of the forwarder's choosing would never expire.
const MAX_AUTHORIZATION_MS = 60_000
// A phone's lookup can be refused once (one per computer every few seconds), so it gets a second.
const LOOKUPS_BEFORE_BRIDGE = 2

type Identity = { userId: string; relayHostId: string }
type Handlers = { [Op in ForwarderOp]: (input: ForwarderRequest<Op>) => Promise<unknown> }

const SiteReport = z.object({
  accounts: z
    .array(
      z.looseObject({
        ...ForwarderUsageSchema.shape,
        hosts: z.number().optional(),
        phones: z.number().optional(),
        desktops: z.number().optional()
      })
    )
    .max(10_000),
  batch: ForwarderBatchSchema.optional(),
  health: z.unknown().optional()
})
const EndedQuestion = z.object({ sessionIds: z.array(z.string().max(256)).max(500) })

/** Answers the forwarder, and only about computers that are assigned to it. */
export class ForwarderService {
  // How often each phone was told, for this move, that its computer is on the other relay.
  private readonly moved = new Map<string, { move: string; told: number }>()
  private readonly handlers: Handlers
  private readonly links: ForwardedLinks
  private reports = Promise.resolve()
  private pendingReports = 0
  private readonly limits: ForwarderLimits

  constructor(
    private readonly config: RelayConfig,
    private readonly keys: ForwarderKeys,
    private readonly route: RelayRoute,
    private readonly assignments: SchedulerAssignments,
    private readonly store: RelayCredentialStore,
    private readonly journal?: ReportJournal,
    private readonly now: () => number = Date.now
  ) {
    const cell = route.node?.id??FORWARDER_CELL_ID
    const scope=(id:string)=>route.node?`${cell}:${id}`:id
    this.limits = new ForwarderLimits(now)
    this.links = new ForwardedLinks(
      config,
      route,
      journal?.peer ? (id) => journal.rememberDesktop(id) : undefined
    )
    const mine = <T extends Identity>(input: T): T => {
      if (!route.isPlaced(input)) {
        throw new RelayStoreError('not_on_this_relay')
      }
      return input
    }
    const soon = <T extends { deadline: number }>(input: T): T => ({
      ...input,
      deadline: Math.min(input.deadline, now() + MAX_AUTHORIZATION_MS)
    })
    this.handlers = {
      heartbeat: async ({ controls, trafficCounter, desktop, evidence }): Promise<HeartbeatAnswer> => {
        if (route.node?.generation && (evidence?.generation !== route.node.generation ||
          !evidence.boot || !journal?.acceptsWriter(evidence.boot,now(),true))) {
          throw new RelayStoreError('not_on_this_relay')
        }
        if (route.node) {
          route.node.evidence = evidence
          route.node.observed = now()
        }
        return {
        maintenance:route.node?.maintenance,
        leave: route.heartbeat(controls, trafficCounter, desktop),
        maxShareDevicesPerAccount: config.maxShareDevicesPerAccount ?? 0,
        takesShareDevices: await store.takesShareDevices().catch(() => false)
      }},
      admit: async (input) => await this.admit(input.relayHostId, input.credential),
      verify: async (input) => await assignments.verifyForwarded(input, input.assignmentEpoch,route),
      recordBasis: async (input) => await store.recordConnectionBasis({...soon(mine(input)),basisConnId:scope(input.basisConnId)}),
      failReservation: async (input) => {
        // Also after the computer left: an invite it was holding becomes usable again.
        if (route.wasPlaced(input)) {
          await store.failReservation(input)
        }
      },
      recordDirect: async (input) => await store.recordDirectAuthorization({...soon(mine(input)),directAuthId:scope(input.directAuthId)}),
      install: async (input) => 
        await store.installCredential({...mine(input),authorization:input.authorization.mode==='relay-basis'?
          {...input.authorization,basisConnId:scope(input.authorization.basisConnId)}:
          {...input.authorization,directAuthId:scope(input.authorization.directAuthId)}}, cell),
      installStatus: async (input) => await store.installStatus(mine(input)),
      confirmResume: async (input) => await store.confirmResume({...mine(input),basisConnId:scope(input.basisConnId)}),
      deactivateBasis: async ({ basisConnId }) => await store.deactivateBasis(scope(basisConnId)),
      createInvite: async (input) => 
        await store.createInvite(mine(input), input.relayDeviceId, cell),
      revoke: async (input) => 
        await store.revoke(mine(input), input.relayDeviceId, cell),
      declareShareDevice: async (input) =>
        await store.declareShareDevice(mine(input), input.relayDeviceId),
      isShareDevice: async (input) => await store.isShareDevice(mine(input), input.relayDeviceId)
    }
  }

  /** Undefined for a path that is not the forwarder's. */
  async handle(request: Request): Promise<Response | undefined> {
    const { pathname } = new URL(request.url)
    if (!pathname.startsWith(FORWARDER_PATH)) {
      return undefined
    }
    const bearer = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1]
    const name = pathname.slice(FORWARDER_PATH.length)
    const capabilities = name === 'site/report/capabilities' && request.method === 'GET'
    if ((!capabilities && request.method !== 'POST') || !bearer || !this.keys.accepts(bearer)) {
      return Response.json({ error: 'not_found' }, { status: 404 })
    }
    if(this.route.node && name==='site/report'){ return Response.json({error:'batch_required'},{status:409}) }
    const batch = name === 'site/report/batch'
    const report = name === 'site/report' || batch
    if (this.route.disabled && name !== 'heartbeat' && !report) {
      return Response.json({ error: 'disabled' }, { status: 503 })
    }
    if (!this.limits.request(name)) {
      return Response.json({ error: 'busy' }, { status: 503 })
    }
    const peer = this.journal?.peer
    if (capabilities && peer) {
      try {
        return Response.json(
          await exchange(peer, AbortSignal.timeout(SITE_TIMEOUT_MS), 'capabilities')
        )
      } catch {
        return Response.json({ error: 'unavailable' }, { status: 503 })
      }
    }
    const policy = name === 'site/report/policy'
    if ((batch || policy) && this.route.node?.generation &&
        !this.journal?.acceptsWriter(request.headers.get('x-relay-writer') ?? '',this.now())) {
      return Response.json({error:'wrong_writer'},{status:409})
    }
    const length = Number(request.headers.get('content-length') ?? Number.NaN)
    if (!(length <= (batch || policy ? 4 * MAX_BODY_BYTES : MAX_BODY_BYTES))) {
      return Response.json({ error: 'request_too_large' }, { status: 413 })
    }
    const body = await readBody(request)
    if (report || policy) {
      // A sender timeout can leave the previous batch awaiting confirmation here.
      // Bound the queue to one periodic report and the two shutdown attempts.
      if (this.pendingReports >= 3) {
        return Response.json({ error: 'report_busy' }, { status: 503 })
      }
      this.pendingReports++
      if(this.route.node){this.route.node.inFlight=this.pendingReports}
      const answer = this.reports.then(() =>
        batch || policy
          ? this.forwardBatch(body, policy, request.headers.get('x-relay-current') === '1')
          : this.siteReport(body)
      )
      this.reports = answer.then(
        () => undefined,
        () => undefined
      )
      try {
        return await answer
      } finally {
        this.pendingReports--
        if(this.route.node){this.route.node.inFlight=this.pendingReports}
      }
    }
    if (this.route.disabled && name !== 'heartbeat') {
      return Response.json({ error: 'disabled' }, { status: 503 })
    }
    if (name.startsWith('site/') && !this.limits.siteQuestion()) {
      return Response.json({ error: 'busy' }, { status: 503 })
    }
    if (name === 'site/ended-sessions') {
      return await this.endedSessions(body)
    }
    if (name === 'site/desktop-consume') {
      return await this.links.consume(body, request.signal)
    }
    if (name === 'site/desktop-watch') {
      return await this.limits.watch(
        () => this.links.watch(body, request.signal),
        () => Response.json({ error: 'busy' }, { status: 503 })
      )
    }
    return Object.hasOwn(FORWARDER_REQUESTS, name)
      ? await this.answer(name as ForwarderOp, body)
      : Response.json({ error: 'not_found' }, { status: 404 })
  }

  private async answer<Op extends ForwarderOp>(op: Op, body: unknown): Promise<Response> {
    const input = FORWARDER_REQUESTS[op].safeParse(body)
    if (!input.success) {
      return Response.json({ error: 'invalid_request' }, { status: 400 })
    }
    try {
      const answer = await this.limits.run(op, input.data, () =>
        this.handlers[op](input.data as ForwarderRequest<Op>)
      )
      if ('refused' in answer) {
        const status = answer.refused === 'busy' ? 503 : 409
        return Response.json({ error: answer.refused }, { status })
      }
      return Response.json({ result: answer.result ?? null })
    } catch (error) {
      if (error instanceof RelayStoreError) {
        return Response.json({ error: error.code }, { status: 409 })
      }
      console.warn(JSON.stringify({ event: 'apimes_relay_forwarder_request_failed', op }))
      return Response.json({ error: 'temporarily_unavailable' }, { status: 503 })
    }
  }

  /** Where a phone that reached this relay belongs. `here` also covers a credential nobody knows. */
  async whereIs(owner: Identity & {relayDeviceId:string; paired:boolean}, credential: string): Promise<'here' | 'moved' | 'bridge'> {
    return owner && this.route.isPlaced(owner)
      ? await this.movedOrBridge(owner, credential)
      : 'here'
  }

  private async admit(relayHostId: string, credential: string): Promise<AdmitAnswer> {
    const owner = await this.ownerOf(relayHostId, credential)
    if (!owner) {
      return { kind: 'invalid' }
    }
    if (!this.route.isPlaced(owner)) {
      return { kind: await this.movedOrBridge(owner, credential) }
    }
    const reservation = await this.store.reserveCredential(relayHostId, credential)
    if (reservation === INVITE_BUSY) {
      return { kind: 'busy' }
    }
    return reservation ? { kind: 'reserved', reservation } : { kind: 'invalid' }
  }

  async ownerOf(relayHostId: string, credential: string) {
    const resume = await this.store.resolveResume(relayHostId, credential)
    const found = resume ?? (await this.store.resolveInviteForMove(relayHostId, credential))
    return found && { ...found, relayHostId, paired: resume !== null }
  }

  // A paired phone asks again where its computer is. A teammate's computer and a phone still
  // pairing only know this address, as does whoever keeps returning: those are carried over.
  private async movedOrBridge(
    owner: Identity & { relayDeviceId: string; paired: boolean },
    credential: string
  ): Promise<'moved' | 'bridge'> {
    const shared = async () =>
      await this.store.isShareDevice(owner, owner.relayDeviceId).catch(() => false)
    if (!owner.paired || (await shared())) {
      return 'bridge'
    }
    const phone = hashCredential(credential)
    const move = `${await this.assignments.epochOf(owner)}:${this.route.isPlaced(owner)}`
    const before = this.moved.get(phone)
    const told = before?.move === move ? before.told : 0
    if (told >= LOOKUPS_BEFORE_BRIDGE) {
      return 'bridge'
    }
    this.moved.delete(phone)
    this.moved.set(phone, { move, told: told + 1 })
    if (this.moved.size > MAX_MOVED) {
      this.moved.delete(this.moved.keys().next().value!)
    }
    return 'moved'
  }

  private async forwardBatch(body: unknown, policy: boolean, current: boolean) {
    const journal = this.journal
    if (!journal?.peer) {
      return Response.json({ error: 'disabled' }, { status: 503 })
    }
    if (this.route.disabled) {
      this.refuseBatch(journal, body)
      return Response.json({ error: 'disabled' }, { status: 503 })
    }
    const peer = journal.peer
    const signal = AbortSignal.timeout(SITE_TIMEOUT_MS)
    const seen = this.route.reportable()
    const users = new Set(seen.map((row) => row.userId))
    const desktopUsers = journal.desktopUsers()
    const activeUsers=this.route.node ? new Set(seen.filter(host=>this.route.isPlaced(host)).map(host=>host.userId)) : users
    const allowed = (id: string) => this.route.node
      ? activeUsers.has(id) || (desktopUsers.has(id)&&this.route.forwardsLinksOf(id))
      : users.has(id) || desktopUsers.has(id)
    try {
      if (policy) {
        const query = z
          .strictObject({
            cell: z.literal(this.route.node?.id??FORWARDER_CELL_ID),
            receipt: z.record(z.string(), z.unknown()).optional(),
            accounts: z.array(z.strictObject({ user_id: z.string() })).max(20000)
          })
          .parse(body)
        query.accounts = query.accounts.filter((row) => allowed(row.user_id))
        if (query.receipt) {
          journal.confirmPeer(query.receipt)
        }
        const answer = await exchange(peer, signal, 'policy', {
          cell: query.cell,
          accounts: query.accounts
        })
        const hosts = new Set(seen.filter(h=>!this.route.node||this.route.isPlaced(h)).map((row) => row.relayHostId))
        return Response.json({
          awaiting_settlement: seen.length > 0 || journal.hasPendingPeer(),
          blocked: Array.isArray(answer.blocked) ? answer.blocked.filter((id) => allowed(id)) : [],
          blocked_reasons: Object.fromEntries(
            Object.entries(answer.blocked_reasons ?? {}).filter(([id]) => allowed(id))
          ),
          limit_exempt_hosts: Array.isArray(answer.limit_exempt_hosts)
            ? answer.limit_exempt_hosts.filter((id) => hosts.has(id))
            : [],
          next_report_seconds: answer.next_report_seconds,
          require_app_attestation: answer.require_app_attestation,
          max_desktop_links_per_account: answer.max_desktop_links_per_account,
          max_paired_phones_per_account: answer.max_paired_phones_per_account
        })
      }
      const item = envelope.parse(body)
      if (this.route.node?.generation && this.route.node.generation !== item.generation) {
        throw new Error('wrong generation')
      }
      const report = z
        .strictObject({
          cell: z.literal(this.route.node?.id??FORWARDER_CELL_ID),
          accounts: SiteReport.shape.accounts.max(20000),
          health: z.unknown().optional()
        })
        .parse(JSON.parse(item.payload))
      const arrivedAt = Date.now()
      const settle = current ? this.route.prepareSettlement(report.accounts, arrivedAt) : undefined
      // A retry must preserve the receipt hash, even after the account has moved.
      const live = Buffer.alloc(Math.ceil(report.accounts.length / 8))
      if (this.route.node && current) {
        report.accounts.forEach((row,index) => {
          if (allowed(row.user_id)) { live[index >> 3]! |= 1 << (index % 8) }
        })
      }
      const late = this.route.node && report.accounts.some(row=>
        ((row.bytes??0)>0 && !activeUsers.has(row.user_id) && !this.route.settlement.acceptsTail(row.user_id)) ||
        ((row.desktop_bytes??0)>0 && !journal.desktopTailCurrent(row.user_id,arrivedAt) && !this.route.forwardsLinksOf(row.user_id)))
      const receipt = await journal.forward(
        item,
        !late && report.accounts.every(
          (row) =>
            users.has(row.user_id) ||
            (desktopUsers.has(row.user_id) &&
              row.hosts === 0 &&
              row.phones === 0 &&
              row.bytes === 0)
        ),
        signal,
        () => {
          // A historical snapshot cannot retire hosts that left after it was captured.
          if (settle) {
            settle()
            journal.settleDesktops(
              new Set(report.accounts.filter((row) => row.desktops).map((row) => row.user_id)),
              arrivedAt
            )
          }
        },
        this.route.node && current ? live.toString('base64') : undefined
      )
      return Response.json(receipt)
    } catch (err) {
      if (err instanceof Error && err.message==='unconfirmed or unauthorized') {this.refuseBatch(journal,body)}
      return Response.json({ error: 'report_unconfirmed' }, { status: 503 })
    }
  }

  /** The forwarder keeps the batch and sends it again; here it stays on record in case it never can. */
  private refuseBatch(journal: ReportJournal, body: unknown): void {
    const item = envelope.safeParse(body)
    if (item.success && journal.refusePeer(item.data)) {
      this.route.setAside('held', usageIn(item.data.payload))
    }
  }

  /** Once an administrator disabled the forwarder, its journal entries here no longer hold a stop. */
  closeBooks(): void {
    const { journal } = this
    if (!journal?.peer) {
      return
    }
    const { payload, desktops } = journal.peerOwed()
    if (payload !== undefined) {
      this.route.setAside('unconfirmed', usageIn(payload))
    }
    if (desktops.length > 0) {
      this.route.setAside(
        'unsettled',
        desktops.map((user_id) => ({ user_id }))
      )
    }
    journal.forgetPeer()
  }

  private async siteReport(body: unknown): Promise<Response> {
    const report = SiteReport.safeParse(body)
    if (!report.success) {
      return Response.json({ error: 'invalid_request' }, { status: 400 })
    }
    const arrivedAt = Date.now()
    const { settlement } = this.route
    const seen = this.route.reportable()
    const { batch, health, accounts } = report.data
    const fresh = settlement.uncounted(accounts, batch)
    if (this.route.disabled) {
      this.route.setAside('disabled', fresh)
      settlement.counted(accounts, batch, arrivedAt)
      return Response.json({ blocked: [] })
    }
    const placed = new Set(seen.map(({ userId }) => userId))
    const users = new Set([
      ...placed,
      ...accounts.map(({ user_id }) => user_id).filter((userId) => this.route.linkKnown(userId))
    ])
    const hosts = new Set(seen.map(({ relayHostId }) => relayHostId))
    // Whoever is only linked there has no phones there.
    const linkOnly = (user_id: string) => users.has(user_id) && !placed.has(user_id)
    const rows = fresh
      .filter(({ user_id }) => users.has(user_id))
      .map((row) => (linkOnly(row.user_id) ? { ...row, bytes: 0, hosts: 0, phones: 0 } : row))
    const refused = fresh
      .filter(({ user_id }) => !placed.has(user_id))
      .map((row) => (linkOnly(row.user_id) ? { ...row, desktop_bytes: 0 } : row))
    // The forwarder learns only about accounts it serves.
    const listed = (value: unknown, known: ReadonlySet<string>) =>
      Array.isArray(value) ? value.filter((item) => known.has(item)) : []
    const policy = (answer: Record<string, unknown>) => {
      const { relay_route: _route, relay_usage_review: _review, ...rest } = answer
      return {
        ...rest,
        blocked: listed(answer.blocked, users),
        blocked_reasons: Object.fromEntries(
          Object.entries(answer.blocked_reasons ?? {}).filter(([userId]) => users.has(userId))
        ),
        limit_exempt_hosts: listed(answer.limit_exempt_hosts, hosts)
      }
    }
    return await this.askSite(
      '',
      { cell: FORWARDER_CELL_ID, accounts: rows, health },
      (answer) => {
        for (const { user_id, desktops } of accounts) {
          if (desktops && users.has(user_id)) {
            this.route.linkSeen(user_id)
          }
        }
        this.route.review.add('unticketed', refused)
        settlement.counted(accounts, batch, arrivedAt)
        return policy(answer)
      },
      policy
    )
  }

  private async endedSessions(body: unknown): Promise<Response> {
    const question = EndedQuestion.safeParse(body)
    return question.success
      ? await this.askSite(
          './ended-sessions',
          // APIMes answers only about these accounts' sessions.
          { ...question.data, user_ids: [...this.route.accounts()] },
          ({ ended }) => ({ ended })
        )
      : Response.json({ error: 'invalid_request' }, { status: 400 })
  }

  private async askSite(
    path: string,
    body: object,
    keep: (answer: Record<string, unknown>) => object,
    /** For an answer that could not write the usage down but still says whom to serve. */
    keepPolicy?: (policy: Record<string, unknown>) => object
  ): Promise<Response> {
    const api = this.config.accountReport
    if (!api) {
      return Response.json({ error: 'not_configured' }, { status: 503 })
    }
    try {
      const response = await fetch(new URL(path, api.url), {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${api.secret}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(SITE_TIMEOUT_MS)
      })
      if (!response.ok) {
        const { policy } = (await response.json()) as { policy?: Record<string, unknown> }
        return Response.json(
          { error: 'site_unavailable', policy: policy && keepPolicy?.(policy) },
          { status: 502 }
        )
      }
      return Response.json(keep((await response.json()) as Record<string, unknown>))
    } catch {
      return Response.json({ error: 'site_unavailable' }, { status: 502 })
    }
  }
}

async function readBody(request: Request): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), BODY_MS)
  })
  try {
    return await Promise.race([request.json().catch(() => null), late])
  } finally {
    clearTimeout(timer)
  }
}

function usageIn(payload: string): ForwarderUsage[] {
  try {
    return SiteReport.parse(JSON.parse(payload)).accounts
  } catch {
    return []
  }
}
