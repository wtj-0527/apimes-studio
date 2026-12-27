import { z } from 'zod'
import type { ConnectorHelloRequest } from '@apimes-cloud/connector-contract'
import { numeric, type repo, type GitHubConfig, type Reply } from './github-auth.js'
import { clip, eventSender as sender, inRepo, type GitHubEvent as RoutedEvent } from './github-events.js'
import { GitHubPermissions } from './github-permissions.js'
import type { Outbox } from './outbox.js'

// GitHub works a pull request's mergeability out on request; ask again until it has.
const CONFLICT_CHECK_MS = 3000
const CONFLICT_CHECKS = 6
const pullState = z.object({
  state: z.string(),
  title: z.string(),
  mergeable: z.boolean().nullable(),
  user: sender.nullable(),
  head: z.object({ sha: z.string() }),
  base: z.object({ ref: z.string(), sha: z.string() })
})
const baseChange = inRepo.extend({
  number: z.number().int().positive(),
  pull_request: z.object({
    merged: z.boolean().nullish(),
    base: z.object({ ref: z.string() })
  })
})

export class Full extends Error {}

/** What GitHub never says in an event, so it is read: who may see an alert, and what conflicts. */
export abstract class GitHubWatch extends GitHubPermissions {
  constructor(box: Outbox, config: GitHubConfig) {
    super(box, config)
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS gh_conflicts(installation TEXT,repo TEXT,name TEXT,number INTEGER,base TEXT,conflicted INTEGER,due INTEGER,tries INTEGER,at INTEGER,PRIMARY KEY(installation,repo,number))'
    )
  }
  protected abstract route(events: RoutedEvent[], viewers?: ReadonlySet<string>): number
  override sweep(now: number) {
    super.sweep(now)
    this.db.prepare('DELETE FROM gh_conflicts WHERE at<=?').run(now - 30 * 86400000)
  }
  protected guard<T>(work: () => T): T | Reply {
    try {
      return this.outbox.transaction(work)
    } catch (error) {
      if (error instanceof Full) {
        return [503]
      }
      throw error
    }
  }
  protected hosts(installation: string, repository: z.infer<typeof repo>) {
    return this.db
      .prepare(`SELECT r.account,r.machine,l.user,l.login,h.hello,g.bot,g.users FROM gh_repos r
JOIN gh_links l USING(account,machine) JOIN hosts h USING(account,machine)
LEFT JOIN gh_rules g ON g.account=r.account AND g.machine=r.machine AND g.installation=r.installation AND g.repo=r.repo AND g.user=l.user
WHERE r.installation=? AND r.repo=? AND r.name=? COLLATE NOCASE`)
      .all(installation, repository.id, repository.full_name)
  }
  /** Who, of the people linked to this repository, GitHub itself would show this alert. */
  protected async alertViewers(event: RoutedEvent): Promise<Set<string>> {
    const people = new Map(
      this.hosts(event.installation, event.repository)
        .filter((row) => this.rulesOf(row).some((rule) => rule.event === event.event))
        .map((row) => [String(row.user), String(row.login)])
    )
    const viewers = new Set<string>()
    if (!people.size) {
      return viewers
    }
    const signal = AbortSignal.timeout(8000)
    const allowed = event.alert === 'secret' ? ['admin'] : ['admin', 'write']
    try {
      const token = await this.installationToken(event.installation, signal)
      await Promise.all(
        [...people].slice(0, 20).map(async ([id, login]) => {
          const answer = z.object({ permission: z.string(), user: z.object({ id: numeric }) }).safeParse(
            await this.api(
              `/repos/${event.repository.full_name}/collaborators/${login}/permission`,
              token,
              { signal }
            ).catch(() => null)
          )
          if (answer.data?.user.id === id && allowed.includes(answer.data.permission)) {
            viewers.add(id)
          }
        })
      )
    } catch {
      this.outbox.metrics?.inc('github_alert_check_failed_total')
    }
    return viewers
  }
  protected rulesOf(row: Record<string, unknown>) {
    const hello: ConnectorHelloRequest = JSON.parse(String(row.hello))
    return (hello.triggers ?? []).flatMap((rule) => (rule.source === 'github' ? [rule] : []))
  }
  /** A pull request changed, or something merged into its base: its followed ones may conflict now. */
  protected noteBaseChange(kind: string, action: string, payload: unknown) {
    if (!this.config.github4 || kind !== 'pull_request') {
      return
    }
    const p = baseChange.safeParse(payload).data
    if (!p) {
      return
    }
    if (['opened', 'reopened', 'synchronize', 'edited'].includes(action)) {
      this.followConflicts(p, { number: p.number })
    } else if (action === 'closed' && p.pull_request.merged) {
      this.followConflicts(p, { base: p.pull_request.base.ref })
    }
  }
  private followed(installation: string, repository: z.infer<typeof repo>) {
    const numbers = new Set<number>()
    for (const row of this.hosts(installation, repository)) {
      for (const rule of this.rulesOf(row)) {
        const number = Number(/[#:](\d{1,10})$/.exec(rule.subject ?? '')?.[1])
        if (rule.event === 'pr_conflicted' && number) {
          numbers.add(number)
        }
      }
    }
    return numbers
  }
  protected followConflicts(
    p: { installation: { id: string }; repository: z.infer<typeof repo> },
    change: { number?: number; base?: string | undefined }
  ) {
    if (!this.config.github4 || (!change.number && !change.base)) {
      return
    }
    const now = Date.now()
    const follow = this.db.prepare(`INSERT INTO gh_conflicts VALUES(?,?,?,?,NULL,NULL,?,0,?)
ON CONFLICT DO UPDATE SET due=excluded.due,tries=0,name=excluded.name,at=excluded.at
WHERE ? IS NULL OR base IS NULL OR base=?`)
    for (const number of this.followed(p.installation.id, p.repository)) {
      if (!change.number || change.number === number) {
        const base = change.base ?? null
        const due = now + CONFLICT_CHECK_MS
        const { id, full_name: name } = p.repository
        follow.run(p.installation.id, id, name, number, due, now, base, base)
      }
    }
  }
  private checking = false
  /** Reads the pull requests due a conflict check, and starts what waits on one that now conflicts. */
  async checkConflicts(now: number) {
    if (this.checking || !this.config.github4) {
      return
    }
    this.checking = true
    try {
      const due = this.db
        .prepare('SELECT * FROM gh_conflicts WHERE due<=? ORDER BY due LIMIT 20')
        .all(now)
      for (const row of due) {
        await this.checkConflict(row, now)
      }
    } finally {
      this.checking = false
    }
  }
  private async checkConflict(row: Record<string, unknown>, now: number) {
    const installation = String(row.installation)
    const repository = { id: String(row.repo), full_name: String(row.name) }
    const number = Number(row.number)
    const key = [installation, repository.id, number]
    if (!this.followed(installation, repository).has(number)) {
      this.db
        .prepare('DELETE FROM gh_conflicts WHERE installation=? AND repo=? AND number=?')
        .run(...key)
      return
    }
    const pr = await this.installationToken(installation)
      .then((token) => this.api(`/repos/${repository.full_name}/pulls/${number}`, token))
      .then((answer) => pullState.parse(answer))
      .catch(() => null)
    if (!pr || (pr.state === 'open' && pr.mergeable === null)) {
      const tries = Number(row.tries) + 1
      const again = tries < CONFLICT_CHECKS ? now + CONFLICT_CHECK_MS * 2 ** tries : null
      // Unless a newer change already asked for a fresh look.
      this.db
        .prepare(
          'UPDATE gh_conflicts SET due=?,tries=? WHERE installation=? AND repo=? AND number=? AND due=?'
        )
        .run(again, tries, ...key, Number(row.due))
      return
    }
    const conflicted = pr.state === 'open' && pr.mergeable === false
    const author = pr.user ?? { id: '9919', login: 'github', type: 'Organization' }
    this.guard(() => {
      if (conflicted && row.conflicted !== 1) {
        this.route([
          {
            installation,
            repository,
            event: 'pr_conflicted',
            number,
            sender: author,
            personal: false,
            key: [repository.id, number, 'pr_conflicted', pr.head.sha, pr.base.sha].join(':'),
            occurredAt: now,
            text: clip(pr.title),
            url: `https://github.com/${repository.full_name}/pull/${number}`
          }
        ])
      }
      this.db
        .prepare(
          'UPDATE gh_conflicts SET base=?,conflicted=?,due=CASE WHEN due=? THEN NULL ELSE due END WHERE installation=? AND repo=? AND number=?'
        )
        .run(pr.base.ref, Number(conflicted), Number(row.due), ...key)
    })
  }
}
