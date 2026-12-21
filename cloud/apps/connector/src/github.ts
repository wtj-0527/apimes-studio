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
const requestReviewComment = inRepo.extend({
  pull_request: number,
  comment: comment.extend({ user: sender })
})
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

// `/<slug> handle request` or `/<slug>: request`, as before; or `@<mention> [bot name] request` at the
// start of a line that isn't quoted or in a code block.
type CommentRequest =
  | { via: 'slash'; handle: string | undefined; prompt: string }
  | { via: 'mention'; before: string; rest: string }
type Bot = NonNullable<ConnectorHelloRequest['bots']>[number]
type Candidate = { owner: Owner; bot: Bot; role: 'owner' | 'member' }
/** A request in the comment's place: its number, whether it is a pull request, and the comment. */
type RequestPlace = z.infer<typeof inRepo> & {
  number: number
  pull: boolean
  comment: z.infer<typeof comment> & { user: z.infer<typeof sender> }
}
/** A public answer to a request no single bot could take, posted after its transaction commits. */
type Answer = { installation: string; repository: z.infer<typeof repo>; number: number; body: string }

// Anything Orca or this app wrote carries it (github-issues.ts `marker`), so its own words never ask.
const OWN_MARK = '<!-- apimes'
const NAME_END = /[\s,，:：.。!！?？、]/
const norm = (text: string) => text.normalize('NFKC').toLowerCase()
/** How much of `text`'s start is `key` (normalized), ending at a word break; 0 when it isn't. */
function prefixOf(text: string, key: string): number {
  const want = norm(key)
  if (!want) {
    return 0
  }
  for (let n = 1; n <= Math.min(text.length, want.length * 2); n++) {
    if (norm(text.slice(0, n)) === want && (n === text.length || NAME_END.test(text[n] ?? ''))) {
      return n
    }
  }
  return 0
}
// Shown in a public comment: no code span ends early and no one is pinged.
const shown = (name: string) => name.replaceAll('`', "'").replaceAll('@', '@\u200b')

/** One GitHub event as rules match it and deliveries quote it. */
type GitHubEvent = {
  request?: { ask: CommentRequest; place: RequestPlace } | undefined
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
    const answers: Answer[] = []
    const reply = await this.take(raw, h, answers)
    if (reply[0] === 202) {
      for (const answer of answers) {
        await this.postAnswer(answer)
      }
    }
    return reply
  }
  /** Posts as this app, marked so it never asks; a failure leaves the request unanswered. */
  private async postAnswer({ installation, repository, number, body }: Answer) {
    try {
      const token = await this.issueWriteToken(installation, repository.id)
      await this.api(`/repos/${repository.full_name}/issues/${number}/comments`, token, {
        method: 'POST',
        json: { body }
      })
    } catch {
      this.outbox.metrics?.inc('github_answer_failed_total')
    }
  }
  private async take(raw: Buffer, h: IncomingHttpHeaders, answers: Answer[]): Promise<Reply> {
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
          const requests = event.request ? this.dispatchRequest(event.request, answers) : 0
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
  private parseCommand(body: string): CommentRequest | undefined {
    if (body.length > CONNECTOR_LIMITS.maxTriggerTextLength || body.includes(OWN_MARK)) {
      return
    }
    if (body.startsWith(this.command)) {
      const match = /^(?: ([a-z0-9]+(?:-[a-z0-9]+)*)|:) ([\s\S]+)$/.exec(
        body.slice(this.command.length)
      )
      const prompt = match?.[2]?.trim()
      return prompt ? { via: 'slash', handle: match?.[1], prompt } : undefined
    }
    const mention = this.config.mention?.toLowerCase()
    if (!mention) {
      return
    }
    const lines = body.split('\n')
    let fenced = false
    for (const [i, line] of lines.entries()) {
      const text = line.trimStart()
      if (/^(```|~~~)/.test(text)) {
        fenced = !fenced
        continue
      }
      if (fenced || text.startsWith('>')) {
        continue
      }
      const match = /^@([A-Za-z0-9-]+)(?=$|[\s,，:：.。!！?？])[,，:：]?/.exec(text)
      if (match?.[1]?.toLowerCase() === mention) {
        const before = lines.slice(0, i).join('\n')
        const rest = [text.slice(match[0].length), ...lines.slice(i + 1)].join('\n')
        return before.trim() || rest.trim() ? { via: 'mention', before, rest } : undefined
      }
    }
  }
  /** Who the request names, among the bots that may take it, and what it asks. */
  private resolve(ask: CommentRequest, bots: Bot[]) {
    if (ask.via === 'slash') {
      const { handle } = ask
      return {
        prompt: ask.prompt,
        named: handle ? (bot: Bot) => bot.handle === handle : null
      }
    }
    const text = ask.rest.replace(/^\s+/, '')
    let best = { length: 0, key: '' }
    for (const bot of bots) {
      for (const key of [bot.name, bot.handle ?? '']) {
        const length = prefixOf(text, key)
        if (length > best.length) {
          best = { length, key: norm(key) }
        }
      }
    }
    const rest = best.length ? text.slice(best.length).replace(/^[\s,，:：、]+/, '') : text
    return {
      prompt: [ask.before, rest].join('\n').trim(),
      named: best.length
        ? (bot: Bot) => norm(bot.name) === best.key || norm(bot.handle ?? '') === best.key
        : null
    }
  }
  /**
   * A request goes to the one bot it names; unnamed, to the repository's bot, else the asker's
   * default, else the only bot that may take it. When several still may, the asker is told how to
   * name one. A member asks only a bot whose Who can ask (or the repository's rule) lists them.
   */
  private dispatchRequest(
    { ask, place }: NonNullable<GitHubEvent['request']>,
    answers: Answer[]
  ) {
    const { comment, repository, sender, installation, number } = place
    if (sender.type !== 'User' || comment.user.type !== 'User' || comment.user.id !== sender.id) {
      return 0
    }
    const now = Date.now()
    const askedAt = Date.parse(comment.created_at)
    if (!Number.isFinite(askedAt) || askedAt > now + 60000 || askedAt < now - 86400000) {
      return 0
    }
    const candidates = this.hosts(installation.id, repository).flatMap((row): Candidate[] => {
      const owner: Owner = [String(row.account), String(row.machine)]
      const hello: ConnectorHelloRequest = JSON.parse(String(row.hello))
      if (!hello.sources.includes('github')) {
        return []
      }
      const ruled: string[] = row.bot ? JSON.parse(String(row.users)) : []
      return (hello.bots ?? []).flatMap((bot): Candidate[] => {
        const here = bot.sharedAppWorkspaces?.find(
          (w) => w.source === 'github' && w.workspaceId === installation.id
        )
        if (
          bot.paused ||
          !here ||
          (here.repos && !here.repos.includes(repository.id)) ||
          (row.bot && bot.id !== row.bot)
        ) {
          return []
        }
        if (row.user === sender.id) {
          return [{ owner, bot, role: 'owner' }]
        }
        return ruled.includes(sender.id) || here.members.includes(sender.id)
          ? [{ owner, bot, role: 'member' }]
          : []
      })
    })
    const { prompt, named } = this.resolve(
      ask,
      candidates.map((c) => c.bot)
    )
    if (!prompt) {
      return 0
    }
    let pool = named ? candidates.filter((c) => named(c.bot)) : candidates
    if (!named && pool.length > 1) {
      const preferred = pool.filter(
        (c) => c.role === 'owner' && c.bot.id === this.defaultBot(c.owner, sender.id)
      )
      pool = preferred.length === 1 ? preferred : pool
    }
    const key = `ask:${repository.id}:${comment.id}`
    if (pool.length > 1) {
      const owner = pool[0]!.owner
      if (
        this.db.prepare('INSERT OR IGNORE INTO gh_seen VALUES(?,?)').run(key, now).changes &&
        this.allow([[`answer:${owner[0]}`, 3600000, 30]], now)
      ) {
        const names = [...new Set(pool.map((c) => shown(c.bot.name)))]
        const example = `${this.config.mention ? `@${this.config.mention}` : this.command} ${names[0]} …`
        answers.push({
          installation: installation.id,
          repository,
          number,
          body: [
            `这里有多个 Bot 可以回答：${names.join('、')}。请写 \`${example}\` 指定一个。`,
            `Several bots can answer here: ${names.join(', ')}. Name one, as in \`${example}\`.`,
            `${OWN_MARK}:ask -->`
          ].join('\n\n')
        })
      }
      return 0
    }
    const target = pool[0]
    if (!target) {
      return 0
    }
    const { owner, bot, role } = target
    if (!this.db.prepare('INSERT OR IGNORE INTO gh_seen VALUES(?,?)').run(key, now).changes) {
      return 0
    }
    const thread = `github:${installation.id}:${repository.id}:${number}`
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
          kind: place.pull ? 'pull_request' : 'issue',
          id: `${repository.full_name}#${number}`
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
      const ask = this.parseCommand(body)
      const asked = ask && requestComment.safeParse(payload)
      return {
        ...this.said(p, 'comment', p.issue.number, p.comment, body),
        request:
          ask && asked?.success
          ? {
              ask,
              place: {
                ...asked.data,
                number: asked.data.issue.number,
                pull: asked.data.issue.pull_request !== undefined
              }
            }
          : undefined
      }
    }
    if (kind === 'pull_request_review_comment' && action === 'created') {
      const p = reviewComment.parse(payload)
      const body = p.comment.body ?? ''
      const ask = this.parseCommand(body)
      const asked = ask && requestReviewComment.safeParse(payload)
      return {
        ...this.said(p, 'review_comment', p.pull_request.number, p.comment, body),
        request:
          ask && asked?.success
          ? { ask, place: { ...asked.data, number: asked.data.pull_request.number, pull: true } }
          : undefined
      }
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
          (row.bot && e.request) ||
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
              (w) =>
                w.source === 'github' &&
                w.workspaceId === installation &&
                (!w.repos || w.repos.includes(id))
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
