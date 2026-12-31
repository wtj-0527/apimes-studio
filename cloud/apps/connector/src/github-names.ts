// A repository is its installation and id. Its name is what GitHub last said it is called: events come
// late and repeat, so one that disagrees only has GitHub asked, and never names the repository itself.
import { z } from 'zod'
import type { ConnectorHelloRequest } from '@apimes-cloud/connector-contract'
import { repo } from './github-auth.js'
import { GitHubPermissions } from './github-permissions.js'

const ASK_AGAIN_MS = 60000
const ASKS_PER_INSTALLATION = 30
const ANSWER_MS = 3000
const payloadRepos = z.object({
  repository: repo.optional().catch(undefined),
  repositories_added: z.array(repo).optional().catch(undefined)
})

export type HostBot = NonNullable<ConnectorHelloRequest['bots']>[number]
type Place = { installation: string; repo: string }

/** Whether a bot's GitHub connection covers a repository: its installation, and its `repos` when set. */
export const botReaches = (bot: HostBot | undefined, installation: string, repository: string) =>
  (bot?.sharedAppWorkspaces ?? []).some(
    (w) =>
      w.source === 'github' &&
      w.workspaceId === installation &&
      (!w.repos || w.repos.includes(repository))
  )
/** Its API path by id: one by name reads whichever repository has that name now. */
export const repoPath = (repository: string) => `/repositories/${repository}`

export class GitHubNames extends GitHubPermissions {
  private readonly asking = new Map<string, Promise<void>>()
  private readonly asked = new Map<string, { until: number; n: number }>()

  protected hosts(installation: string, repository: string) {
    return this.db
      .prepare(`SELECT r.account,r.machine,r.name,l.user,l.login,h.hello,g.bot,g.users,
EXISTS(SELECT 1 FROM gh_repos o WHERE o.account=r.account AND o.machine=r.machine AND o.name=r.name COLLATE NOCASE AND o.repo<>r.repo) contested
FROM gh_repos r JOIN gh_links l USING(account,machine) JOIN hosts h USING(account,machine)
LEFT JOIN gh_rules g ON g.account=r.account AND g.machine=r.machine AND g.installation=r.installation AND g.repo=r.repo AND g.user=l.user
WHERE r.installation=? AND r.repo=?`)
      .all(installation, repository)
  }
  /** Asks GitHub about every repository whose kept name this event, or another repository, disputes. */
  protected async settleNames(installation: string, payload: unknown) {
    const { repository, repositories_added = [] } = payloadRepos.parse(payload)
    const signal = AbortSignal.timeout(ANSWER_MS)
    if (repository && this.renamed(installation, repository)) {
      await this.askName({ installation, repo: repository.id }, signal)
    }
    const named = [...(repository ? [repository] : []), ...repositories_added]
    const rivals = named.flatMap((r) => this.rivals(r)).slice(0, 5)
    await Promise.all(rivals.map((place) => this.askName(place, signal)))
  }
  private renamed(installation: string, { id, full_name }: z.infer<typeof repo>) {
    return this.db
      .prepare('SELECT 1 FROM gh_repos WHERE installation=? AND repo=? AND name<>? LIMIT 1')
      .get(installation, id, full_name)
  }
  /** GitHub gives a name to one repository, so another kept under it was renamed. */
  private rivals({ id, full_name }: z.infer<typeof repo>) {
    return this.db
      .prepare(
        'SELECT DISTINCT installation,repo FROM gh_repos WHERE name=? COLLATE NOCASE AND repo<>? LIMIT 5'
      )
      .all(full_name, id)
      .map((row): Place => ({ installation: String(row.installation), repo: String(row.repo) }))
  }
  private mayAsk(key: string, most: number) {
    const now = Date.now()
    const kept = this.asked.get(key)
    const window = kept && kept.until > now ? kept : { until: now + ASK_AGAIN_MS, n: 0 }
    if (window.n >= most) {
      return false
    }
    if (this.asked.size > 10000) {
      this.asked.clear()
    }
    this.asked.set(key, { ...window, n: window.n + 1 })
    return true
  }
  private askName(place: Place, signal: AbortSignal): Promise<void> {
    const key = `${place.installation}:${place.repo}`
    const running = this.asking.get(key)
    if (running) {
      return running
    }
    if (!this.mayAsk(key, 1) || !this.mayAsk(place.installation, ASKS_PER_INSTALLATION)) {
      return Promise.resolve()
    }
    const asking = this.readName(place, signal)
      .catch(() => this.outbox.metrics?.inc('github_name_check_failed_total'))
      .finally(() => this.asking.delete(key))
    this.asking.set(key, asking)
    return asking
  }
  private async readName(place: Place, signal: AbortSignal) {
    // GitHub mints this only while the installation still reaches the repository.
    const { token } = await this.repositoryToken(place, { metadata: 'read' }, signal)
    const now = repo.parse(await this.api(repoPath(place.repo), token, { signal }))
    if (now.id !== place.repo) {
      throw new Error('Another repository answered')
    }
    // Rows removed meanwhile stay removed: this only renames those still here.
    this.db
      .prepare('UPDATE gh_repos SET name=? WHERE installation=? AND repo=? AND name<>?')
      .run(now.full_name, place.installation, place.repo, now.full_name)
  }
  /** A token for one repository, which GitHub refuses once the installation can't reach it. */
  protected async repositoryToken(
    { installation, repo }: Place,
    permissions: Record<string, string>,
    signal?: AbortSignal
  ) {
    return z.object({ token: z.string().min(1), expires_at: z.iso.datetime() }).parse(
      await this.api(`/app/installations/${installation}/access_tokens`, await this.appJwt(), {
        method: 'POST',
        json: { repository_ids: [Number(repo)], permissions },
        signal
      })
    )
  }
  private scoped = new Map<string, { token: string; until: number }>()
  /** A token that writes only one repository's issues, whatever the installation itself may do. */
  protected async issueWriteToken(id: string, repository: string, signal?: AbortSignal) {
    const key = `${id}:${repository}`
    const kept = this.scoped.get(key)
    if (kept && kept.until > Date.now()) {
      return kept.token
    }
    const { token, expires_at } = await this.repositoryToken(
      { installation: id, repo: repository },
      { issues: 'write', metadata: 'read' },
      signal
    )
    this.scoped.set(key, { token, until: Date.parse(expires_at) - 600000 })
    return token
  }
}
