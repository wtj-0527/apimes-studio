import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import { z } from 'zod'
import {
  ConnectorDeliverySchema,
  matchesTrigger,
  type ConnectorHelloRequest,
  CONNECTOR_LIMITS
} from '@apimes-cloud/connector-contract'
import type { Outbox, Owner } from './outbox.js'
import { GitHubAuth, numeric, repo, type Reply, type GitHubConfig } from './github-auth.js'

const base = z.object({ action: z.string(), installation: z.object({ id: numeric }) })
const sender = z.object({ id: numeric, login: z.string().max(100), type: z.string() })
const inRepo = base.extend({ repository: repo, sender })
const closed = inRepo.extend({
  number: z.number().int().positive(),
  pull_request: z.object({ merged: z.boolean(), title: z.string(), closed_at: z.iso.datetime() })
})
const number = z.object({ number: z.number().int().positive() })
const comment = z.object({
  id: numeric,
  body: z.string().nullable(),
  html_url: z.url(),
  created_at: z.iso.datetime()
})
const issueComment = inRepo.extend({ issue: number, comment })
const requestComment = inRepo.extend({
  issue: number.extend({ pull_request: z.object({}).optional() }),
  comment: comment.extend({ user: sender })
})
const issueOpened = inRepo.extend({
  issue: number.extend({
    title: z.string(),
    body: z.string().nullable(),
    html_url: z.url(),
    created_at: z.iso.datetime()
  })
})
const reviewComment = inRepo.extend({ pull_request: number, comment })
const review = inRepo.extend({
  pull_request: number,
  review: z.object({
    id: numeric,
    body: z.string().nullable(),
    state: z.string().toLowerCase(),
    html_url: z.url(),
    submitted_at: z.iso.datetime()
  })
})
const sha = z.string().regex(/^[0-9a-f]{40}$/)
const suite = z.object({
  id: numeric,
  status: z.string().nullable(),
  conclusion: z.string().nullable(),
  latest_check_runs_count: z.number().int().nonnegative().optional(),
  app: z.object({ name: z.string() }).nullable().optional()
})
const checkSuite = inRepo.extend({
  check_suite: suite.extend({
    head_sha: sha,
    updated_at: z.iso.datetime(),
    pull_requests: z.array(
      z.object({ number: z.number().int().positive(), head: z.object({ sha }) })
    )
  })
})
const suites = z.object({ total_count: z.number().int(), check_suites: z.array(suite) })
type Suite = z.infer<typeof suite>
type CheckSuite = z.infer<typeof checkSuite>

// A conclusion that isn't one of these failed: failure, cancelled, timed_out, action_required, stale.
const PASSED = new Set(['success', 'neutral', 'skipped'])
const CI_EVENTS = ['ci_failed', 'ci_passed', 'ci_finished']
const WHOLE_CI_EVENTS = ['ci_passed', 'ci_finished']

type CommentCommand = { handle: string | undefined; prompt: string }

/** One GitHub event as rules match it and deliveries quote it. */
type GitHubEvent = {
  command?: CommentCommand | undefined
  installation: string
  repository: z.infer<typeof repo>
  event: string
  number?: number
  sender: z.infer<typeof sender>
  // A person's issue, comment or review: never the owner's, as the bot acts as its owner on GitHub.
  personal: boolean
  key: string
  occurredAt: number
  text: string
  url: string
}

const clip = (text: string) => text.slice(0, CONNECTOR_LIMITS.maxTriggerTextLength)
const suiteName = (s: Suite) => `${s.app?.name ?? `check suite ${s.id}`} ${s.conclusion}`

class Full extends Error {}
export class GitHubApp extends GitHubAuth {
  constructor(
    box: Outbox,
    config: GitHubConfig,
    private wake: (owner: Owner) => void
  ) {
    super(box, config)
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS gh_counts(key TEXT,until INTEGER,n INTEGER,PRIMARY KEY(key,until))'
    )
  }
  override sweep(now: number) {
    super.sweep(now)
    this.db.prepare('DELETE FROM gh_counts WHERE until<=?').run(now)
  }
  /** Counts one against each [key, window, most] when every one has room; kept across restarts. */
  protected allow(limits: readonly [string, number, number][], now: number) {
    return this.outbox.transaction(() => {
      const windows = limits.map(([key, ms, most]) => {
        const until = (Math.floor(now / ms) + 1) * ms
        const n = this.db.prepare('SELECT n FROM gh_counts WHERE key=? AND until=?').get(key, until)
        return { key, until, full: Number(n?.n ?? 0) >= most }
      })
      if (windows.some((w) => w.full)) {
        return false
      }
      const bump = this.db.prepare(
        'INSERT INTO gh_counts VALUES(?,?,1) ON CONFLICT(key,until) DO UPDATE SET n=n+1'
      )
      for (const w of windows) {
        bump.run(w.key, w.until)
      }
      return true
    })
  }
  async receive(raw: Buffer, h: IncomingHttpHeaders): Promise<Reply> {
    const sig = h['x-hub-signature-256']
    if (
      typeof sig !== 'string' ||
      !/^sha256=[a-f0-9]{64}$/.test(sig) ||
      ![
        this.config.secret,
        ...(this.config.previous && Date.now() < this.config.previous.until
          ? [this.config.previous.secret]
          : [])
      ].some((key) =>
        timingSafeEqual(
          Buffer.from(sig.slice(7), 'hex'),
          createHmac('sha256', key).update(raw).digest()
        )
      )
    ) {
      this.outbox.metrics?.inc('invalid_signature_total')
      return [401]
    }
    const id = h['x-github-delivery']
    if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) {
      return [400]
    }
    const kind = h['x-github-event']
    if (
      kind !== 'installation' &&
      kind !== 'installation_repositories' &&
      kind !== 'pull_request' &&
      kind !== 'issues' &&
      kind !== 'issue_comment' &&
      kind !== 'pull_request_review' &&
      kind !== 'pull_request_review_comment' &&
      kind !== 'check_suite'
    ) {
      return [202]
    }
    const payload = JSON.parse(raw.toString())
    const { action, installation } = base.parse(payload)
    const ci = kind === 'check_suite' && action === 'completed' ? checkSuite.parse(payload) : null
    const first = this.guard((): Reply | null => {
      if (
        !this.db.prepare('INSERT OR IGNORE INTO gh_seen VALUES(?,?)').run(id, Date.now()).changes
      ) {
        this.outbox.metrics?.inc('duplicates_total')
        return [200, { status: 'duplicate' }]
      }
      if (kind === 'installation' && (action === 'deleted' || action === 'suspend')) {
        this.revoke(installation.id)
      } else if (kind === 'installation_repositories' && action === 'removed') {
        for (const item of z.array(repo).parse(payload.repositories_removed)) {
          this.revoke(installation.id, item.id)
        }
      } else if (kind === 'installation_repositories' && action === 'added') {
        // Hosts already linked to the installation get the new repository without connecting again.
        const insert = this.db.prepare(`INSERT OR IGNORE INTO gh_repos
SELECT DISTINCT installation,?,?,org,account,machine FROM gh_repos WHERE installation=?`)
        for (const item of z.array(repo).parse(payload.repositories_added)) {
          insert.run(item.id, item.full_name, installation.id)
        }
      } else if (ci) {
        return null
      } else {
        const event = this.parse(kind, action, payload)
        if (event) {
          const requests = event.command ? this.dispatchComment(payload, event.command) : 0
          return [202, { status: event.event, count: requests + this.route([event]) }]
        }
      }
      return [202]
    })
    if (first || !ci) {
      return first ?? [202]
    }
    // GitHub's API is read outside the transaction; what it finds is queued in a second one.
    const events = await this.checks(ci)
    return this.guard((): Reply => [202, { status: 'ci', count: this.route(events) }])
  }
  private guard<T>(work: () => T): T | Reply {
    try {
      return this.outbox.transaction(work)
    } catch (error) {
      if (error instanceof Full) {
        return [503]
      }
      throw error
    }
  }
  private parseCommand(body: string): CommentCommand | undefined {
    if (!body.startsWith(this.command) || body.length > CONNECTOR_LIMITS.maxTriggerTextLength) {
      return
    }
    const match = /^(?: ([a-z0-9]+(?:-[a-z0-9]+)*)|:) ([\s\S]+)$/.exec(
      body.slice(this.command.length)
    )
    const prompt = match?.[2]?.trim()
    return prompt ? { handle: match?.[1], prompt } : undefined
  }
  private dispatchComment(payload: unknown, { handle, prompt }: CommentCommand) {
    const parsed = requestComment.safeParse(payload)
    if (!parsed.success) {
      return 0
    }
    const { comment, issue, repository, sender, installation } = parsed.data
    if (sender.type !== 'User' || comment.user.type !== 'User' || comment.user.id !== sender.id) {
      return 0
    }
    const now = Date.now()
    const askedAt = Date.parse(comment.created_at)
    if (!Number.isFinite(askedAt) || askedAt > now + 60000 || askedAt < now - 86400000) {
      return 0
    }
    const candidates = this.hosts(installation.id, repository).flatMap((row) => {
      const role = row.user === sender.id ? ('owner' as const) : ('member' as const)
      if (role === 'member' && (!row.bot || !JSON.parse(String(row.users)).includes(sender.id))) {
        return []
      }
      const owner: Owner = [String(row.account), String(row.machine)]
      const hello: ConnectorHelloRequest = JSON.parse(String(row.hello))
      if (!hello.sources.includes('github')) {
        return []
      }
      const id = row.bot ?? (handle ? null : this.defaultBot(owner, sender.id))
      return (hello.bots ?? []).flatMap((bot) =>
        (!handle || bot.handle === handle) &&
        ((handle && !row.bot) || bot.id === id) &&
        !bot.paused &&
        bot.sharedAppWorkspaces?.some(
          (w) => w.source === 'github' && w.workspaceId === installation.id
        )
          ? [{ owner, bot, role }]
          : []
      )
    })
    const target = candidates[0]
    if (!target || candidates.length !== 1) {
      return 0
    }
    const { owner, bot, role } = target
    const key = `ask:${repository.id}:${comment.id}`
    if (!this.db.prepare('INSERT OR IGNORE INTO gh_seen VALUES(?,?)').run(key, now).changes) {
      return 0
    }
    const thread = `github:${installation.id}:${repository.id}:${issue.number}`
    const delivery = ConnectorDeliverySchema.safeParse({
      kind: 'start',
      deliveryId: `gh_${installation.id}_${repository.id}_ask_${comment.id}`,
      seq: now,
      expiresAt: now + 86400000,
      conversation: {
        source: 'github',
        externalId: role === 'member' ? `${thread}:member:${sender.id}` : thread
      },
      agent: bot.agent,
      placeId: Buffer.from(JSON.stringify(['bot', bot.id])).toString('base64url'),
      prompt,
      mentioned: true,
      askedAt,
      asker: {
        userId: sender.id,
        name: sender.login,
        role,
        text: prompt,
        context: [],
        place: {
          kind: issue.pull_request ? 'pull_request' : 'issue',
          id: `${repository.full_name}#${issue.number}`
        },
        url: comment.html_url
      }
    })
    if (!delivery.success) {
      return 0
    }
    const result = this.outbox.enqueue(owner, delivery.data, now)
    if (result === 'full') {
      throw new Full()
    }
    if (result !== 'queued') {
      return 0
    }
    this.wake(owner)
    return 1
  }
  private parse(kind: string, action: string, payload: unknown): GitHubEvent | null {
    if (kind === 'pull_request' && action === 'closed') {
      const p = closed.parse(payload)
      const event = p.pull_request.merged ? 'pr_merged' : 'pr_closed'
      const occurredAt = Date.parse(p.pull_request.closed_at)
      return {
        installation: p.installation.id,
        repository: p.repository,
        event,
        number: p.number,
        sender: p.sender,
        personal: false,
        key: [p.repository.id, p.number, event, occurredAt].join(':'),
        occurredAt,
        text: clip(p.pull_request.title),
        url: `https://github.com/${p.repository.full_name}/pull/${p.number}`
      }
    }
    if (kind === 'issues' && action === 'opened') {
      const { issue, ...p } = issueOpened.parse(payload)
      const text = issue.body ? `${issue.title}\n\n${issue.body}` : issue.title
      return this.said(
        p,
        'issue_opened',
        issue.number,
        { ...issue, id: String(issue.number) },
        text
      )
    }
    if (kind === 'issue_comment' && action === 'created') {
      const p = issueComment.parse(payload)
      const body = p.comment.body ?? ''
      return {
        ...this.said(p, 'comment', p.issue.number, p.comment, body),
        command: this.parseCommand(body)
      }
    }
    if (kind === 'pull_request_review_comment' && action === 'created') {
      const p = reviewComment.parse(payload)
      return this.said(p, 'review_comment', p.pull_request.number, p.comment, p.comment.body ?? '')
    }
    if (kind === 'pull_request_review' && action === 'submitted') {
      const p = review.parse(payload)
      const { state, body } = p.review
      // A bare comment review's line comments each come as their own review_comment.
      if (state === 'commented' && !body?.trim()) {
        return null
      }
      return this.said(
        p,
        'review',
        p.pull_request.number,
        { ...p.review, created_at: p.review.submitted_at },
        `${state}: ${body ?? ''}`
      )
    }
    return null
  }
  private said(
    p: z.infer<typeof inRepo>,
    event: string,
    n: number,
    item: { id: string; html_url: string; created_at: string },
    text: string
  ): GitHubEvent {
    return {
      installation: p.installation.id,
      repository: p.repository,
      event,
      number: n,
      sender: p.sender,
      personal: true,
      key: [p.repository.id, n, event, item.id].join(':'),
      occurredAt: Date.parse(item.created_at),
      text: clip(text),
      url: item.html_url
    }
  }
  private hosts(installation: string, repository: z.infer<typeof repo>) {
    return this.db
      .prepare(`SELECT r.account,r.machine,l.user,h.hello,g.bot,g.users FROM gh_repos r
JOIN gh_links l USING(account,machine) JOIN hosts h USING(account,machine)
LEFT JOIN gh_rules g ON g.account=r.account AND g.machine=r.machine AND g.installation=r.installation AND g.repo=r.repo AND g.user=l.user
WHERE r.installation=? AND r.repo=? AND r.name=? COLLATE NOCASE`)
      .all(installation, repository.id, repository.full_name)
  }
  /** A finished check suite's CI events, for its pull requests whose head it ran on (or for its
   *  repo alone when it has none). Whether all of the commit's CI is done is read from GitHub. */
  private async checks(p: CheckSuite): Promise<GitHubEvent[]> {
    const s = p.check_suite
    const wanted = new Set(
      this.hosts(p.installation.id, p.repository).flatMap((row) =>
        (JSON.parse(String(row.hello)) as ConnectorHelloRequest).triggers?.flatMap((rule) =>
          rule.source === 'github' && 'event' in rule ? [rule.event] : []
        )
      )
    )
    if (!CI_EVENTS.some((event) => wanted.has(event))) {
      return []
    }
    const pulls = s.pull_requests.filter((pr) => pr.head.sha === s.head_sha)
    // A commit that is no longer its pull request's head: its result is stale.
    if (s.pull_requests.length > 0 && pulls.length === 0) {
      return []
    }
    const { id, full_name: name } = p.repository
    const found: { event: string; key: string; text: string }[] = []
    if (!PASSED.has(s.conclusion ?? '')) {
      found.push({ event: 'ci_failed', key: `${id}:${s.head_sha}:ci_failed`, text: suiteName(s) })
    }
    if (WHOLE_CI_EVENTS.some((event) => wanted.has(event))) {
      const all = await this.commitSuites(p).catch(() => {
        this.outbox.metrics?.inc('ci_eval_failed_total')
        return null
      })
      if (all?.every((x) => x.status === 'completed')) {
        const failed = all.filter((x) => !PASSED.has(x.conclusion ?? ''))
        const digest = createHash('sha256')
          .update(
            all
              .map((x) => `${x.id}=${x.conclusion}`)
              .sort()
              .join(',')
          )
          .digest('hex')
          .slice(0, 32)
        const text = [`result=${failed.length ? 'failed' : 'passed'}`, ...failed.map(suiteName)]
        found.push({
          event: 'ci_finished',
          key: `${id}:${s.head_sha}:ci_finished:${digest}`,
          text: text.join('\n')
        })
        if (!failed.length) {
          found.push({
            event: 'ci_passed',
            key: `${id}:${s.head_sha}:ci_passed:${digest}`,
            text: text[0] ?? ''
          })
        }
      }
    }
    const occurredAt = Date.parse(s.updated_at)
    return found.flatMap(({ event, key, text }) =>
      (pulls.length ? pulls : [undefined]).map((pr) => ({
        installation: p.installation.id,
        repository: p.repository,
        event,
        number: pr?.number,
        sender: p.sender,
        personal: false,
        key: pr ? `${key}:${pr.number}` : key,
        occurredAt,
        text: clip(text),
        url: pr
          ? `https://github.com/${name}/pull/${pr.number}`
          : `https://github.com/${name}/commit/${s.head_sha}/checks`
      }))
    )
  }
  /** The commit's check suites that run anything, with this one as its webhook says it ended. */
  private async commitSuites(p: CheckSuite): Promise<Suite[]> {
    const signal = AbortSignal.timeout(8000)
    const token = await this.installationToken(p.installation.id, signal)
    const list: Suite[] = []
    for (let page = 1; page <= 5; page++) {
      const answer = suites.parse(
        await this.api(
          `/repos/${p.repository.full_name}/commits/${p.check_suite.head_sha}/check-suites?per_page=100&page=${page}`,
          token,
          { signal }
        )
      )
      list.push(...answer.check_suites)
      if (list.length >= answer.total_count || !answer.check_suites.length) {
        break
      }
    }
    const own = p.check_suite
    return [
      ...list.filter((x) => x.id !== own.id && x.latest_check_runs_count !== 0),
      { ...own, status: 'completed' }
    ]
  }
  private revoke(installation: string, repository?: string) {
    this.db
      .prepare('DELETE FROM gh_repos WHERE installation=? AND (? IS NULL OR repo=?)')
      .run(installation, repository ?? null, repository ?? null)
    this.db
      .prepare("DELETE FROM gh_trips WHERE json_extract(grant_json,'$.installation')=?")
      .run(installation)
    this.db
      .prepare('DELETE FROM deliveries WHERE id GLOB ?')
      .run(`gh_${installation}_${repository ?? '*'}_*`)
  }
  private route(events: GitHubEvent[]): number {
    const now = Date.now()
    let count = 0
    const first = events[0]
    if (!first) {
      return 0
    }
    const { installation, repository } = first
    const { id, full_name: name } = repository
    const ref = `github:${installation}:${id}`
    const rows = this.hosts(installation, repository)
    for (const e of events) {
      // A flood of new issues neither spends the bot's turns nor fills its owner's queue.
      if (e.event === 'issue_opened' && !this.allow([[`opened:${id}`, 3600000, 30]], now)) {
        this.outbox.metrics?.inc('issue_opened_limited_total')
        continue
      }
      const subject = e.number ? `${name}#${e.number}` : undefined
      const subjectRef = e.number ? `${ref}:${e.number}` : undefined
      const actorId = e.sender.id
      for (const row of rows) {
        const owner: Owner = [String(row.account), String(row.machine)]
        const hello: ConnectorHelloRequest = JSON.parse(String(row.hello))
        if (
          !hello.sources.includes('github') ||
          !hello.features.includes('trigger') ||
          // CI is GitHub's own report, whoever started it.
          (!CI_EVENTS.includes(e.event) && e.sender.type !== 'User') ||
          // A repository command must never also run as an owner's automation.
          (row.bot && e.command) ||
          (e.personal && actorId === row.user)
        ) {
          continue
        }
        for (const rule of hello.triggers ?? []) {
          if (
            rule.source !== 'github' ||
            rule.inThread ||
            !matchesTrigger(
              rule,
              {
                source: 'github',
                event: e.event,
                actorId,
                in: name,
                inRef: ref,
                subject,
                subjectRef,
                text: e.text
              },
              { ownerUserId: String(row.user), botUserId: '' }
            )
          ) {
            continue
          }
          const bot = hello.bots?.find((b) => b.id === rule.botId && !b.paused)
          if (
            !bot?.sharedAppWorkspaces?.some(
              (w) => w.source === 'github' && w.workspaceId === installation
            )
          ) {
            continue
          }
          const digest = createHash('sha256')
            .update(JSON.stringify([e.key, rule.id, rule.automationId, bot.id]))
            .digest('hex')
          const delivery = ConnectorDeliverySchema.parse({
            deliveryId: `gh_${installation}_${id}_${digest}`,
            seq: now,
            kind: 'trigger',
            expiresAt: now + 86400000,
            conversation: { source: 'github', externalId: subjectRef ?? ref },
            automationId: rule.automationId,
            triggerId: rule.id,
            botId: bot.id,
            event: {
              key: e.key,
              actorId,
              actor: e.sender.login,
              fromOwner: actorId === row.user ? true : undefined,
              occurredAt: e.occurredAt,
              place: name,
              subject,
              text: e.text,
              url: e.url
            }
          })
          if (this.outbox.refuse(owner[0], now)) {
            continue
          }
          const result = this.outbox.enqueue(owner, delivery, now)
          if (result === 'full') {
            throw new Full()
          }
          if (result === 'queued') {
            this.outbox.usage?.add(owner[0], 'github_events')
            count++
            this.wake(owner)
          }
        }
      }
    }
    return count
  }
}
