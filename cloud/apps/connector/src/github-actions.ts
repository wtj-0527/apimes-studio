// `/v1/connector/actions` for GitHub: find a repository's ref, always; and with actions on, read an
// issue, comment on it, and set its labels and state, as the APIMes Connector app. Writes go only to
// the repositories and from the bots the deployment lists, only for a turn the owner approved (turnFor
// owner), with a token that writes that repository's issues alone; each is rate limited, logged without
// its text, and a post's postId never posts twice.
import {
  CONNECTOR_ACTION_VERBS,
  ConnectorActionRequestSchema,
  type ConnectorActionRequest,
  type ConnectorActionResponse,
  type ConnectorActionResult,
  type ConnectorHelloRequest
} from '@apimes-cloud/connector-contract'
import type { Outbox, Owner } from './outbox.js'
import { GitHubError, type GitHubConfig, type Reply } from './github-auth.js'
import {
  commentSchema,
  GitHubIssues,
  type HostBot,
  marker,
  NO_FIELDS,
  Refusal,
  refuse,
  sha,
  type Fields,
  type Issue,
  type Target
} from './github-issues.js'

const HOUR = 3600000
const KEEP_LOG = 180 * 86400000
const KEEP_POSTS = 30 * 86400000

export class GitHubConnector extends GitHubIssues {
  constructor(box: Outbox, config: GitHubConfig, wake: (owner: Owner) => void) {
    super(box, config, wake)
    this.db.exec(`
CREATE TABLE IF NOT EXISTS gh_actions(account TEXT,post_id TEXT,request_sha TEXT,state TEXT,result_json TEXT,at INTEGER,PRIMARY KEY(account,post_id));
CREATE TABLE IF NOT EXISTS gh_action_log(at INTEGER,account TEXT,machine TEXT,bot TEXT,verb TEXT,installation TEXT,repo TEXT,issue INTEGER,post_id TEXT,text_sha256 TEXT,text_len INTEGER,labels_json TEXT,state TEXT,outcome TEXT,github_url TEXT);
CREATE INDEX IF NOT EXISTS gh_action_log_at ON gh_action_log(at);
`)
  }
  get actionsEnabled() {
    return Boolean(this.config.actions)
  }
  override sweep(now: number) {
    super.sweep(now)
    this.db.prepare('DELETE FROM gh_action_log WHERE at<=?').run(now - KEEP_LOG)
    this.db.prepare('DELETE FROM gh_actions WHERE at<=?').run(now - KEEP_POSTS)
  }
  /** One action's answer: always 200, a refusal in its body. */
  async act(owner: Owner, input: unknown): Promise<Reply> {
    const q = ConnectorActionRequestSchema.parse(input)
    const log: Partial<Record<string, string | number | null>> = {}
    let answer: ConnectorActionResponse
    try {
      answer = { ok: true, result: await this.answer(owner, q, log) }
    } catch (error) {
      answer =
        error instanceof Refusal
          ? { ok: false, refusal: error.refusal, message: error.message }
          : error instanceof GitHubError && error.limited
            ? { ok: false, refusal: 'rate_limited', message: 'GitHub is rate limiting; try later.' }
            : error instanceof GitHubError && error.status < 500
              ? {
                  ok: false,
                  refusal: 'github_refused',
                  message: `GitHub refused it (HTTP ${error.status}).`
                }
              : { ok: false, refusal: 'unavailable', message: "GitHub didn't answer; try again." }
    }
    const outcome = answer.ok ? 'ok' : answer.refusal
    this.outbox.metrics?.inc(`actions_total{verb="${q.verb}",outcome="${outcome}"}`)
    // The log is of what bots did on GitHub's issues.
    if (q.verb !== 'capabilities' && q.verb !== 'find') {
      this.db
        .prepare('INSERT INTO gh_action_log VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(
          Date.now(),
          ...owner,
          q.botId,
          q.verb,
          log.installation ?? null,
          log.repo ?? null,
          log.issue ?? null,
          q.args.postId ?? null,
          q.args.text ? sha(q.args.text) : null,
          q.args.text?.length ?? null,
          q.args.fields?.addLabels || q.args.fields?.removeLabels
            ? JSON.stringify({ add: q.args.fields.addLabels, remove: q.args.fields.removeLabels })
            : null,
          q.args.fields?.state ?? null,
          outcome,
          answer.ok ? (answer.result.url ?? null) : null
        )
    }
    return [200, answer]
  }
  private capabilities(bot: HostBot): ConnectorActionResult {
    const { actions } = this.config
    const has = (bot.sharedAppWorkspaces ?? []).some((w) => w.source === 'github')
    const no = { status: 'no' as const, actor: 'bot' as const }
    const yes = { status: 'yes' as const, actor: 'bot' as const }
    const write =
      has && actions?.writeBots.includes(bot.id)
        ? yes
        : { ...no, reason: actions ? WRITE_WHO : ACTIONS_OFF }
    return {
      sources: [
        {
          source: 'github',
          verbs: {
            ...Object.fromEntries(CONNECTOR_ACTION_VERBS.map((verb) => [verb, no])),
            find: has ? yes : no,
            read: has && actions ? yes : no,
            post: write,
            set: write
          }
        }
      ]
    }
  }
  private async answer(
    owner: Owner,
    q: ConnectorActionRequest,
    log: Partial<Record<string, string | number | null>>
  ): Promise<ConnectorActionResult> {
    const now = Date.now()
    if (this.outbox.refuse(owner[0], now)) {
      refuse('plan_lapsed', 'The APIMes Studio plan has lapsed, so GitHub actions are off.')
    }
    const row = this.db
      .prepare('SELECT hello FROM hosts WHERE account=? AND machine=?')
      .get(...owner)
    const hello: ConnectorHelloRequest | null = row ? JSON.parse(String(row.hello)) : null
    const bot = hello?.bots?.find((b) => b.id === q.botId && !b.paused)
    if (!bot) {
      return refuse('unknown_bot', "This bot isn't connected from this machine, or is paused.")
    }
    if (q.verb === 'capabilities') {
      return this.capabilities(bot)
    }
    if (q.verb === 'find') {
      return this.place(owner, bot, q)
    }
    const actions = this.config.actions ?? refuse('unsupported', ACTIONS_OFF)
    const installations = (bot.sharedAppWorkspaces ?? []).flatMap((w) =>
      w.source === 'github' ? [w.workspaceId] : []
    )
    const writer = actions.writeBots.includes(bot.id)
    if (q.verb !== 'read' && q.verb !== 'post' && q.verb !== 'set') {
      return refuse(
        'unsupported',
        'GitHub takes only read, post and set, on an issue, and finding a repository.'
      )
    }
    const target = this.target(owner, q.ref)
    log.installation = target.installation
    log.repo = target.repo
    log.issue = target.number
    if (!installations.includes(target.installation)) {
      refuse('not_shared', "The bot isn't connected to that GitHub account.")
    }
    if (q.verb === 'read') {
      const canPost = writer && actions.writeRepos.includes(target.repo)
      return this.read(target, q.args.limit ?? 30, q.args.before, canPost)
    }
    // Every write check passes before GitHub is asked anything.
    if (!actions.writeRepos.includes(target.repo)) {
      refuse('repo_not_allowed', `${target.name} takes no writes from APIMes.`)
    }
    if (!writer) {
      refuse('bot_not_allowed', WRITE_WHO)
    }
    if (q.turnFor !== 'owner') {
      refuse(
        'owner_approval_required',
        'GitHub writes go out only once the owner approves them in APIMes Studio.'
      )
    }
    const fields = this.fields(q)
    const token = await this.issueWriteToken(target.installation, target.repo)
    const issue = await this.issue(target, token)
    return q.verb === 'post'
      ? this.post(owner, q, target, token, fields, now)
      : this.set(target, issue, token, fields ?? refuse('invalid_request', NO_FIELDS))
  }
  private async post(
    owner: Owner,
    q: ConnectorActionRequest,
    t: Target,
    token: string,
    fields: Fields | undefined,
    now: number
  ): Promise<ConnectorActionResult> {
    const postId = q.args.postId ?? ''
    const requestSha = sha([t, q.args.text, fields ?? null])
    const prior = this.db
      .prepare('SELECT request_sha,state,result_json,at FROM gh_actions WHERE account=? AND post_id=?')
      .get(owner[0], postId)
    if (prior && prior.request_sha !== requestSha) {
      refuse('postid_reused', 'That postId already posted something else.')
    }
    if (prior?.state === 'done') {
      return JSON.parse(String(prior.result_json))
    }
    // Labels are checked before anything posts, so a bad one never leaves half a change.
    const labels = fields ? await this.labels(t, token, fields) : undefined
    const found = prior ? await this.posted(t, token, postId, Number(prior.at)) : null
    const result = (url: string, id: string): ConnectorActionResult => ({
      target: { ref: this.ref(t, id), label: `${t.name}#${t.number}` },
      url
    })
    let made = found ? result(found.html_url, found.id) : null
    if (!made) {
      if (
        !this.allow(
          [
            [`write:${t.installation}`, 60000, 20],
            [`bot:${q.botId}:hour`, HOUR, 20],
            [`bot:${q.botId}:day`, 24 * HOUR, 100],
            [`issue:${t.repo}:${t.number}`, HOUR, 3]
          ],
          now
        )
      ) {
        refuse('rate_limited', 'Too many GitHub comments for now; try again later.')
      }
      this.db
        .prepare('INSERT OR REPLACE INTO gh_actions VALUES(?,?,?,?,NULL,?)')
        .run(owner[0], postId, requestSha, 'pending', now)
      try {
        const comment = commentSchema.parse(
          await this.api(`/repos/${t.name}/issues/${t.number}/comments`, token, {
            method: 'POST',
            json: { body: `${q.args.text}\n\n${marker(postId)}` }
          })
        )
        made = result(comment.html_url, comment.id)
      } catch (error) {
        if (error instanceof GitHubError && error.status < 500) {
          this.db.prepare('DELETE FROM gh_actions WHERE account=? AND post_id=?').run(owner[0], postId)
          throw error
        }
        // Kept pending: a retry with this postId looks for the comment before posting again.
        return refuse('post_uncertain', "GitHub didn't answer, so the comment may have gone.")
      }
    }
    if (labels && fields) {
      const note = await this.apply(t, token, labels, fields).then(
        () => undefined,
        () => 'The comment went, but its labels or state could not be changed.'
      )
      made = note ? { ...made, note } : made
    }
    this.db
      .prepare("UPDATE gh_actions SET state='done',result_json=? WHERE account=? AND post_id=?")
      .run(JSON.stringify(made), owner[0], postId)
    return made
  }
  private async set(
    t: Target,
    issue: Issue,
    token: string,
    fields: Fields
  ): Promise<ConnectorActionResult> {
    if (!this.allow([[`write:${t.installation}`, 60000, 20]], Date.now())) {
      refuse('rate_limited', 'Too many GitHub writes for now; try again in a minute.')
    }
    await this.apply(t, token, await this.labels(t, token, fields), fields)
    return {
      target: { ref: this.ref(t), label: `${t.name}#${t.number} ${issue.title}`.slice(0, 200) },
      url: issue.html_url
    }
  }
}

const ACTIONS_OFF = 'GitHub actions are off.'
const WRITE_WHO = 'Only the bots this connector allows write on GitHub.'
