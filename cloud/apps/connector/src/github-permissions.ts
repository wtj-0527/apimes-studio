import { z } from 'zod'
import { GITHUB_LOGIN_PATTERN } from '@apimes-cloud/connector-contract'
import { GitHubAuth, GitHubError, numeric, type GitHubConfig, type Reply } from './github-auth.js'
import { PERMISSION_EVENTS } from './github-events.js'
import type { Outbox, Owner } from './outbox.js'

const REFRESH_MS = 600000
const RETRY_MS = 60000
const permissions = z.record(z.string(), z.string())
const appInfo = z.object({ permissions, events: z.array(z.string()) })

/** What the app and each installation may send, so a host offers only events that can come. */
export class GitHubPermissions extends GitHubAuth {
  private app: z.infer<typeof appInfo> | null = null
  private readonly checked = new Map<string, number>()
  constructor(box: Outbox, config: GitHubConfig) {
    super(box, config)
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS gh_permissions(installation TEXT PRIMARY KEY,permissions TEXT)'
    )
  }
  protected notePermissions(installation: string, granted: unknown) {
    const read = permissions.safeParse(granted)
    if (read.success) {
      this.db
        .prepare('INSERT OR REPLACE INTO gh_permissions VALUES(?,?)')
        .run(installation, JSON.stringify(read.data))
    }
  }
  private async refresh(key: string, path: string, keep: (answer: unknown) => void) {
    const now = Date.now()
    if ((this.checked.get(key) ?? 0) > now) {
      return
    }
    if (this.checked.size > 10000) {
      this.checked.clear()
    }
    this.checked.set(key, now + RETRY_MS)
    try {
      keep(await this.api(path, await this.appJwt(), { signal: AbortSignal.timeout(3000) }))
      this.checked.set(key, now + REFRESH_MS)
    } catch {
      this.outbox.metrics?.inc('github_permission_check_failed_total')
    }
  }
  /** Rereads, at most every 10 minutes, what the app and this host's installations may send. */
  async refreshPermissions(owner: Owner) {
    if (!this.config.github4) {
      return
    }
    const installed = this.db
      .prepare('SELECT DISTINCT installation FROM gh_repos WHERE account=? AND machine=? LIMIT 8')
      .all(...owner)
    await Promise.all([
      this.refresh('app', '/app', (answer) => {
        this.app = appInfo.parse(answer)
      }),
      ...installed.map(({ installation: id }) =>
        this.refresh(`i:${id}`, `/app/installations/${id}`, (answer) =>
          this.notePermissions(
            String(id),
            z.object({ permissions }).parse(answer).permissions
          )
        )
      )
    ])
  }
  private get sendable() {
    const { app } = this
    return app
      ? PERMISSION_EVENTS.filter(({ any }) =>
          Object.entries(any).some(
            ([permission, event]) => app.permissions[permission] && app.events.includes(event)
          )
        )
      : []
  }
  get features(): string[] {
    return this.featuresWith(this.sendable)
  }
  /** Every feature this version can offer, whatever the app may send now: that is unknown at start. */
  get possibleFeatures(): string[] {
    return this.featuresWith(PERMISSION_EVENTS)
  }
  private featuresWith(events: readonly { feature: string }[]): string[] {
    return [
      'triggers.github2',
      'triggers.github3',
      'triggers.ci_finished',
      ...(this.config.github4
        ? [
            'triggers.github4',
            'triggers.people',
            'triggers.except',
            'triggers.own',
            ...events.map(({ feature }) => feature)
          ]
        : [])
    ]
  }
  protected override installationExtras(installation: string) {
    const row = this.db
      .prepare('SELECT permissions FROM gh_permissions WHERE installation=?')
      .get(installation)
    if (!this.config.github4 || !row) {
      return {}
    }
    const granted: Record<string, string> = JSON.parse(String(row.permissions))
    const missing = this.sendable.filter(
      ({ any }) => !Object.keys(any).some((permission) => granted[permission])
    )
    return missing.length ? { missingEvents: missing.map(({ event }) => event) } : {}
  }
  /** The GitHub user with exactly this login, for a rule's `from` and `exceptFrom`. */
  async users(owner: Owner, login: string): Promise<Reply> {
    if (!this.config.github4) {
      return [404]
    }
    if (!GITHUB_LOGIN_PATTERN.test(login)) {
      return [200, { members: [], complete: true }]
    }
    const row = this.db
      .prepare('SELECT installation FROM gh_repos WHERE account=? AND machine=? LIMIT 1')
      .get(...owner)
    if (!row) {
      return [409, { error: 'not_linked' }]
    }
    try {
      const found = z
        .object({ id: numeric, login: z.string().regex(GITHUB_LOGIN_PATTERN) })
        .parse(
          await this.api(`/users/${login}`, await this.installationToken(String(row.installation)))
        )
      return [200, { members: [{ id: found.id, name: found.login }], complete: true }]
    } catch (error) {
      return error instanceof GitHubError && error.status === 404
        ? [200, { members: [], complete: true }]
        : [503, { error: 'github_unavailable' }]
    }
  }
}
