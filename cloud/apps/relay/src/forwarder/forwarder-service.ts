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
  sameSecret,
  type AdmitAnswer,
  type ForwarderOp,
  type ForwarderRequest,
  type HeartbeatAnswer
} from './forwarder-protocol.js'
import { ForwardedLinks } from './forwarded-links.js'
import type { RelayRoute } from './relay-route.js'
import type { SchedulerAssignments } from './scheduler-assignments.js'

const MAX_BODY_BYTES = 1024 * 1024
const SITE_TIMEOUT_MS = 9_000
const MAX_MOVED = 20_000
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
        phones: z.number().optional()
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

  constructor(
    private readonly config: RelayConfig,
    private readonly key: string,
    private readonly route: RelayRoute,
    private readonly assignments: SchedulerAssignments,
    private readonly store: RelayCredentialStore,
    private readonly journal?: ReportJournal
  ) {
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
    this.handlers = {
      heartbeat: async ({ controls, trafficCounter, desktop }): Promise<HeartbeatAnswer> => ({
        leave: route.heartbeat(controls, trafficCounter, desktop),
        maxShareDevicesPerAccount: config.maxShareDevicesPerAccount ?? 0,
        takesShareDevices: await store.takesShareDevices().catch(() => false)
      }),
      admit: async (input) => await this.admit(input.relayHostId, input.credential),
      verify: async (input) => await assignments.verifyForwarded(input, input.assignmentEpoch),
      recordBasis: async (input) => await store.recordConnectionBasis(mine(input)),
      failReservation: async (input) => {
        // Also after the computer left: an invite it was holding becomes usable again.
        if (route.wasPlaced(input)) {
          await store.failReservation(input)
        }
      },
      recordDirect: async (input) => await store.recordDirectAuthorization(mine(input)),
      install: async (input) => await store.installCredential(mine(input)),
      installStatus: async (input) => await store.installStatus(mine(input)),
      confirmResume: async (input) => await store.confirmResume(mine(input)),
      deactivateBasis: async ({ basisConnId }) => await store.deactivateBasis(basisConnId),
      createInvite: async (input) => await store.createInvite(mine(input), input.relayDeviceId),
      revoke: async (input) => await store.revoke(mine(input), input.relayDeviceId),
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
    if ((!capabilities && request.method !== 'POST') || !bearer || !sameSecret(bearer, this.key)) {
      return Response.json({ error: 'not_found' }, { status: 404 })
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
    const batch = name === 'site/report/batch'
    const policy = name === 'site/report/policy'
    const length = Number(request.headers.get('content-length') ?? Number.NaN)
    if (!(length <= (batch || policy ? 4 * MAX_BODY_BYTES : MAX_BODY_BYTES))) {
      return Response.json({ error: 'request_too_large' }, { status: 413 })
    }
    const body: unknown = await request.json().catch(() => null)
    if (name === 'site/report' || batch || policy) {
      // A sender timeout can leave the previous batch awaiting confirmation here.
      // Bound the queue to one periodic report and the two shutdown attempts.
      if (this.pendingReports >= 3) {
        return Response.json({ error: 'report_busy' }, { status: 503 })
      }
      this.pendingReports++
      const report = this.reports.then(() =>
        batch || policy
          ? this.forwardBatch(body, policy, request.headers.get('x-relay-current') === '1')
          : this.siteReport(body)
      )
      this.reports = report.then(
        () => undefined,
        () => undefined
      )
      try {
        return await report
      } finally {
        this.pendingReports--
      }
    }
    if (name === 'site/ended-sessions') {
      return await this.endedSessions(body)
    }
    if (name === 'site/desktop-consume') {
      return await this.links.consume(body, request.signal)
    }
    if (name === 'site/desktop-watch') {
      return await this.links.watch(body, request.signal)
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
      const result = await this.handlers[op](input.data as ForwarderRequest<Op>)
      return Response.json({ result: result ?? null })
    } catch (error) {
      if (error instanceof RelayStoreError) {
        return Response.json({ error: error.code }, { status: 409 })
      }
      console.warn(JSON.stringify({ event: 'apimes_relay_forwarder_request_failed', op }))
      return Response.json({ error: 'temporarily_unavailable' }, { status: 503 })
    }
  }

  /** Where a phone that reached this relay belongs. `here` also covers a credential nobody knows. */
  async whereIs(relayHostId: string, credential: string): Promise<'here' | 'moved' | 'bridge'> {
    if (!this.route.hasHost(relayHostId)) {
      return 'here'
    }
    const owner = await this.ownerOf(relayHostId, credential)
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

  private async ownerOf(relayHostId: string, credential: string) {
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
    const peer = journal.peer
    const signal = AbortSignal.timeout(SITE_TIMEOUT_MS)
    const seen = this.route.reportable()
    const users = new Set(seen.map((row) => row.userId))
    const desktopUsers = journal.desktopUsers()
    const allowed = (id: string) => users.has(id) || desktopUsers.has(id)
    try {
      if (policy) {
        const query = z
          .strictObject({
            cell: z.literal(FORWARDER_CELL_ID),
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
        const hosts = new Set(seen.map((row) => row.relayHostId))
        return Response.json({
          awaiting_settlement: seen.length > 0 || journal.status().pendingPeer,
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
      const report = z
        .strictObject({
          cell: z.literal(FORWARDER_CELL_ID),
          accounts: SiteReport.shape.accounts.max(20000),
          health: z.unknown().optional()
        })
        .parse(JSON.parse(item.payload))
      const arrivedAt = Date.now()
      const settle = current ? this.route.prepareSettlement(report.accounts, arrivedAt) : undefined
      const receipt = await journal.forward(
        item,
        report.accounts.every(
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
        }
      )
      return Response.json(receipt)
    } catch {
      return Response.json({ error: 'report_unconfirmed' }, { status: 503 })
    }
  }

  private async siteReport(body: unknown): Promise<Response> {
    const report = SiteReport.safeParse(body)
    if (!report.success) {
      return Response.json({ error: 'invalid_request' }, { status: 400 })
    }
    const arrivedAt = Date.now()
    const { settlement } = this.route
    const seen = this.route.reportable()
    const users = new Set([
      ...seen.map(({ userId }) => userId),
      ...report.data.accounts
        .map(({ user_id }) => user_id)
        .filter((userId) => this.links.carried(userId))
    ])
    const hosts = new Set(seen.map(({ relayHostId }) => relayHostId))
    const { batch, health } = report.data
    const rows = report.data.accounts.filter(({ user_id }) => users.has(user_id))
    return await this.askSite(
      '',
      { cell: FORWARDER_CELL_ID, accounts: settlement.uncounted(rows, batch), health },
      (answer) => {
        settlement.counted(rows, batch, arrivedAt)
        // The forwarder learns only about accounts it serves.
        const listed = (value: unknown, known: ReadonlySet<string>) =>
          Array.isArray(value) ? value.filter((item) => known.has(item)) : []
        const { relay_route: _route, blocked_reasons: reasons, ...rest } = answer
        return {
          ...rest,
          blocked: listed(answer.blocked, users),
          blocked_reasons: Object.fromEntries(
            Object.entries(reasons ?? {}).filter(([userId]) => users.has(userId))
          ),
          limit_exempt_hosts: listed(answer.limit_exempt_hosts, hosts)
        }
      }
    )
  }

  private async endedSessions(body: unknown): Promise<Response> {
    const question = EndedQuestion.safeParse(body)
    return question.success
      ? await this.askSite('./ended-sessions', question.data, ({ ended }) => ({ ended }))
      : Response.json({ error: 'invalid_request' }, { status: 400 })
  }

  private async askSite(
    path: string,
    body: object,
    keep: (answer: Record<string, unknown>) => object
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
        await response.body?.cancel()
        throw new Error(`status ${response.status}`)
      }
      return Response.json(keep((await response.json()) as Record<string, unknown>))
    } catch {
      return Response.json({ error: 'site_unavailable' }, { status: 502 })
    }
  }
}
