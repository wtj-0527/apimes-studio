// GitHub issues as `/actions` reads and writes them: which issue a ref names among a host's
// repositories, what a write may change, and the calls that read an issue and set its labels and state.
import { createHash } from 'node:crypto'
import { z } from 'zod'
import {
  parseConnectorRef,
  type ConnectorActionRequest,
  type ConnectorActionResult,
  type ConnectorHelloRequest
} from '@apimes-cloud/connector-contract'
import type { Owner } from './outbox.js'
import { GitHubApp } from './github.js'
import { GitHubError, numeric } from './github-auth.js'

export const MAX_TEXT = 20000
export const STATES = ['open', 'closed', 'not_planned'] as const

export const label = z.object({ name: z.string() })
export const user = z.object({ login: z.string() }).nullable()
export const issueSchema = z.object({
  number: z.number().int(),
  title: z.string(),
  body: z.string().nullable(),
  state: z.string(),
  state_reason: z.string().nullable().optional(),
  html_url: z.url(),
  created_at: z.iso.datetime(),
  comments: z.number().int().nonnegative(),
  user,
  labels: z.array(z.union([label, z.string()])),
  pull_request: z.unknown().optional()
})
export const commentSchema = z.object({
  id: numeric,
  body: z.string().nullable().optional(),
  html_url: z.url(),
  created_at: z.iso.datetime(),
  user
})
export type Issue = z.infer<typeof issueSchema>
export type Target = { installation: string; repo: string; name: string; number: number }
export type Fields = { addLabels?: string[]; removeLabels?: string[]; state?: (typeof STATES)[number] }

export class Refusal extends Error {
  constructor(
    readonly refusal: string,
    message: string
  ) {
    super(message)
  }
}
export const refuse = (refusal: string, message: string): never => {
  throw new Refusal(refusal, message)
}
export const sha = (value: unknown) =>
  createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex')
export const marker = (postId: string) => `<!-- apimes:${postId} -->`
export const clip = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text)

export type HostBot = NonNullable<ConnectorHelloRequest['bots']>[number]
const REPO_NAME = /^([\w.-]+\/[\w.-]+?)(?:\.git)?$/
const REPO_LINK = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i
const FINDS_PER_MINUTE = 60
const RECONNECT = "Open the bot's Connectors settings and connect GitHub again."

/** The issue verbs' GitHub calls, for GitHubConnector. */
export class GitHubIssues extends GitHubApp {
  /**
   * find: the repository a name, link or ref names, as the ref a rule keeps. Read from this host's own
   * rows alone, so a repository it never connected is no match whether or not it exists.
   */
  protected place(owner: Owner, bot: HostBot, q: ConnectorActionRequest): ConnectorActionResult {
    const { of, ...rest } = q.args
    if (of !== 'place' || Object.keys(rest).length) {
      refuse('unsupported', 'GitHub finds only repositories; name an issue or pull request as owner/repo#17.')
    }
    const input = q.ref?.trim() ?? ''
    const ref = parseConnectorRef(input)
    const id = ref?.source === 'github' && !ref.threadId && !ref.messageId ? ref.containerId : ''
    const name = ref ? undefined : (REPO_NAME.exec(input) ?? REPO_LINK.exec(input))?.[1]
    // Refused, not empty: a desktop reads no match as a place the bot can't reach, and won't save it.
    if (!name && !/^\d+$/.test(id)) {
      refuse('unsupported', 'Name a GitHub repository: owner/repo, its link, or its ref.')
    }
    if (!this.allow([[`find:${owner.join(':')}`, 60000, FINDS_PER_MINUTE]], Date.now())) {
      refuse('rate_limited', 'Too many GitHub lookups for now; try again in a minute.')
    }
    const shared = (bot.sharedAppWorkspaces ?? []).filter((w) => w.source === 'github')
    if (!shared.length) {
      refuse('not_shared', `This bot isn't connected to GitHub. ${RECONNECT}`)
    }
    const found = this.db
      .prepare(
        `SELECT installation,repo,name FROM gh_repos WHERE account=? AND machine=? AND ${name ? 'name=? COLLATE NOCASE' : 'repo=?'}`
      )
      .all(...owner, name ?? id)
    const reached = found.filter((row) =>
      shared.some(
        (w) =>
          w.workspaceId === row.installation && (!w.repos || w.repos.includes(String(row.repo)))
      )
    )
    if (found.length && !reached.length) {
      refuse('not_shared', "This bot isn't turned on for that repository in its Connectors settings.")
    }
    if (!found.length && shared.some((w) => !this.connected(owner, w.workspaceId))) {
      refuse(
        'disconnected',
        `That repository isn't connected, and GitHub access this bot used was removed or suspended. ${RECONNECT}`
      )
    }
    // One repository seen through two installations is one place: rules match its id alone.
    const matches = new Map(
      reached.map((row) => [
        String(row.repo),
        {
          ref: `github:${row.installation}:${row.repo}`,
          label: String(row.name),
          exact: true as const
        }
      ])
    )
    return { matches: [...matches.values()] }
  }
  private connected(owner: Owner, installation: string) {
    return this.db
      .prepare('SELECT 1 FROM gh_repos WHERE account=? AND machine=? AND installation=? LIMIT 1')
      .get(...owner, installation)
  }
  /** The issue a ref names, among the repositories this host connected. */
  protected target(owner: Owner, raw: string | undefined): Target {
    const input = raw?.trim() ?? refuse('invalid_request', 'Name the issue: owner/repo#17 or its link.')
    const ref = parseConnectorRef(input)
    if (ref && ref.source !== 'github') {
      refuse('unsupported', 'Only GitHub issues take actions here.')
    }
    const named =
      /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(input) ??
      /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)(?:[/?#].*)?$/.exec(input)
    const number = Number(ref ? ref.threadId : named?.[2])
    if (!Number.isSafeInteger(number) || number < 1 || (ref && ref.messageId !== undefined)) {
      refuse('invalid_request', 'Name an issue: owner/repo#17, its link, or its ref.')
    }
    const found = ref
      ? this.db
          .prepare(
            'SELECT installation,repo,name FROM gh_repos WHERE account=? AND machine=? AND installation=? AND repo=?'
          )
          .get(...owner, ref.workspaceId, ref.containerId)
      : this.db
          .prepare(
            'SELECT installation,repo,name FROM gh_repos WHERE account=? AND machine=? AND name=? COLLATE NOCASE ORDER BY installation LIMIT 1'
          )
          .get(...owner, named?.[1] ?? '')
    if (!found) {
      return refuse('not_found', "That repository isn't one this computer connected on GitHub.")
    }
    return {
      installation: String(found.installation),
      repo: String(found.repo),
      name: String(found.name),
      number
    }
  }
  protected fields(q: ConnectorActionRequest): Fields | undefined {
    const { text, postId, fields, ...rest } = q.args
    if (Object.keys(rest).length) {
      refuse('invalid_request', `GitHub doesn't take ${Object.keys(rest).join(', ')}.`)
    }
    if (q.verb === 'post' && (!text?.trim() || !postId)) {
      refuse('invalid_request', 'A comment needs its text and a postId.')
    }
    if (q.verb === 'set' && (text || postId)) {
      refuse('invalid_request', 'set takes only fields.')
    }
    if (!fields) {
      return undefined
    }
    const { addLabels, removeLabels, state, ...others } = fields
    if (Object.keys(others).length) {
      refuse('invalid_request', `GitHub issues take labels and state, not ${Object.keys(others).join(', ')}.`)
    }
    const known = STATES.find((s) => s === state?.toLowerCase().replace(/[ -]/g, '_'))
    if (state !== undefined && !known) {
      refuse('invalid_request', 'state is open, closed or not_planned.')
    }
    if (!addLabels && !removeLabels && !known) {
      return refuse('invalid_request', NO_FIELDS)
    }
    return { addLabels, removeLabels, ...(known ? { state: known } : {}) }
  }
  protected async issue(t: Target, token: string): Promise<Issue> {
    const issue = issueSchema.parse(await this.api(`/repos/${t.name}/issues/${t.number}`, token))
    if (issue.pull_request !== undefined) {
      refuse('not_an_issue', 'That is a pull request; only issues take actions.')
    }
    return issue
  }
  protected ref(t: Target, comment?: string) {
    return `github:${t.installation}:${t.repo}:${t.number}${comment ? `:${comment}` : ''}`
  }
  protected async read(
    t: Target,
    limit: number,
    before: string | undefined,
    canPost: boolean
  ): Promise<ConnectorActionResult> {
    const token = await this.installationToken(t.installation)
    const issue = await this.issue(t, token)
    const last = Math.max(1, Math.ceil(issue.comments / limit))
    const page = before ? Number(/^p(\d+)$/.exec(before)?.[1]) : last
    if (!Number.isSafeInteger(page) || page < 1 || page > last) {
      refuse('invalid_request', 'Pass --before as an earlier read gave it.')
    }
    const comments = issue.comments
      ? z
          .array(commentSchema)
          .parse(
            await this.api(
              `/repos/${t.name}/issues/${t.number}/comments?per_page=${limit}&page=${page}`,
              token
            )
          )
      : []
    const author = (u: z.infer<typeof user>) => u?.login ?? 'ghost'
    const messages = comments.map((c) => ({
      ref: this.ref(t, c.id),
      label: author(c.user),
      author: author(c.user),
      text: clip(c.body ?? ''),
      at: Date.parse(c.created_at),
      url: c.html_url
    }))
    if (page === 1) {
      messages.unshift({
        ref: this.ref(t),
        label: author(issue.user),
        author: author(issue.user),
        text: clip(issue.body ? `${issue.title}\n\n${issue.body}` : issue.title),
        at: Date.parse(issue.created_at),
        url: issue.html_url
      })
    }
    return {
      target: { ref: this.ref(t), label: `${t.name}#${t.number} ${issue.title}`.slice(0, 200) },
      url: issue.html_url,
      facts: {
        url: issue.html_url,
        title: issue.title,
        author: author(issue.user),
        state: { name: issue.state_reason ?? issue.state, type: issue.state },
        labels: issue.labels.map((l) => (typeof l === 'string' ? l : l.name).slice(0, 200))
      },
      messages,
      // Whether this bot may write here at all, so a draft for elsewhere is refused before it waits.
      access: { member: true, canRead: true, canPost },
      ...(page > 1 ? { before: `p${page - 1}` } : {})
    }
  }
  /** A comment this app posted with the postId's marker, since the first try. */
  protected async posted(t: Target, token: string, postId: string, since: number) {
    const list = z
      .array(commentSchema)
      .parse(
        await this.api(
          `/repos/${t.name}/issues/${t.number}/comments?per_page=100&since=${new Date(since - 60000).toISOString()}`,
          token
        )
      )
    return (
      list.find(
        (c) =>
          c.user?.login === `${this.config.slug}[bot]` && (c.body ?? '').endsWith(marker(postId))
      ) ?? null
    )
  }
  /** Each named label as the repository spells it; one it lacks is refused, never created. */
  protected async labels(t: Target, token: string, fields: Fields) {
    const wanted = [...(fields.addLabels ?? []), ...(fields.removeLabels ?? [])]
    const have = new Map<string, string>()
    for (let page = 1; wanted.length && page <= 5; page++) {
      const list = z
        .array(label)
        .parse(await this.api(`/repos/${t.name}/labels?per_page=100&page=${page}`, token))
      for (const l of list) {
        have.set(l.name.toLowerCase(), l.name)
      }
      if (list.length < 100) {
        break
      }
    }
    const missing = wanted.filter((name) => !have.has(name.toLowerCase()))
    if (missing.length) {
      refuse('unknown_label', `${t.name} has no label ${missing.join(', ')}.`)
    }
    return have
  }
  protected async apply(t: Target, token: string, have: Map<string, string>, fields: Fields) {
    const path = `/repos/${t.name}/issues/${t.number}`
    const named = (list?: string[]) => (list ?? []).map((n) => have.get(n.toLowerCase()) ?? n)
    if (fields.addLabels?.length) {
      await this.api(`${path}/labels`, token, {
        method: 'POST',
        json: { labels: named(fields.addLabels) }
      })
    }
    for (const name of named(fields.removeLabels)) {
      await this.api(`${path}/labels/${encodeURIComponent(name)}`, token, {
        method: 'DELETE'
      }).catch((error: unknown) => {
        if (!(error instanceof GitHubError && error.status === 404)) {
          throw error
        }
      })
    }
    if (fields.state) {
      await this.api(path, token, {
        method: 'PATCH',
        json:
          fields.state === 'open'
            ? { state: 'open' }
            : {
                state: 'closed',
                state_reason: fields.state === 'not_planned' ? 'not_planned' : 'completed'
              }
      })
    }
  }
}

export const NO_FIELDS = 'Say what to change: labels to add or remove, or a state.'
