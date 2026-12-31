// A repository is its installation and id; its name is only what GitHub last said it is called. Events
// come late and repeat, so one that disagrees is delivered by id and has GitHub asked behind it.
import { z } from 'zod'
import type { ConnectorHelloRequest } from '@apimes-cloud/connector-contract'
import { repo } from './github-auth.js'
import { GitHubPermissions } from './github-permissions.js'
import type { Owner } from './outbox.js'

type Repo = z.infer<typeof repo>
export type HostBot = NonNullable<ConnectorHelloRequest['bots']>[number]

/** Whether a bot's GitHub connection covers a repository: its installation, and its `repos` when set. */
export const botReaches = (bot: HostBot, installation: string, repository: string) =>
  (bot.sharedAppWorkspaces ?? []).some(
    (w) =>
      w.source === 'github' &&
      w.workspaceId === installation &&
      (!w.repos || w.repos.includes(repository))
  )
/** Its API path by id: one by name reads whichever repository has that name now. */
export const repoPath = (repository: string) => `/repositories/${repository}`
const removal = (installation: string, id: string) => `removed:${installation}:${id}`

export abstract class GitHubNames extends GitHubPermissions {
  protected abstract allow(limits: readonly [string, number, number][], now: number): boolean

  /** A host's repositories by name or id; two under one name when one was renamed and which isn't known. */
  protected kept(owner: Owner, by: 'name' | 'repo', value: string) {
    return this.db
      .prepare(
        `SELECT installation,repo,name FROM gh_repos WHERE account=? AND machine=? AND ${by}=? COLLATE NOCASE ORDER BY installation`
      )
      .all(...owner, value)
      .map((row) => ({
        installation: String(row.installation),
        repo: String(row.repo),
        name: String(row.name)
      }))
  }
  protected noteName(installation: string, payload: unknown) {
    const said = repo.safeParse(payload).data
    const differs = 'SELECT 1 FROM gh_repos WHERE installation=? AND repo=? AND name<>? LIMIT 1'
    if (said && this.db.prepare(differs).get(installation, said.id, said.full_name)) {
      this.refreshName(installation, said.id)
    }
  }
  /** Asks GitHub, in the background, what a repository is called; no answer keeps the name it has. */
  protected refreshName(installation: string, id: string) {
    const key = `name:${installation}`
    if (!this.allow([[`${key}:${id}`, 60000, 1], [key, 60000, 30]], Date.now())) {
      return
    }
    const before = this.db
      .prepare('SELECT account,machine,name FROM gh_repos WHERE installation=? AND repo=?')
      .all(installation, id)
    this.installationToken(installation)
      .then((token) => this.api(repoPath(id), token))
      .then((answer) => {
        const now = repo.extend({ id: repo.shape.id.pipe(z.literal(id)) }).parse(answer)
        // Only rows still as they were when asked, or unnamed since for a name this isn't: none is added.
        const rename = this.db.prepare(
          "UPDATE gh_repos SET name=?1 WHERE installation=? AND repo=? AND account=? AND machine=? AND name IN (?6,iif(?1=?6,?6,'#'||repo))"
        )
        // GitHub gives a name to one repository, so any other kept under it has lost it.
        const unname = this.db.prepare(
          "UPDATE gh_repos SET name='#'||repo WHERE account=? AND machine=? AND name=? COLLATE NOCASE AND repo<>?"
        )
        for (const { account, machine, name } of before) {
          if (rename.run(now.full_name, installation, id, account!, machine!, name!).changes) {
            unname.run(account!, machine!, now.full_name, id)
          }
        }
      })
      .catch(() => this.outbox.metrics?.inc('github_name_check_failed_total'))
  }
  protected noteRemoved(installation: string, id: string) {
    const keep = this.db.prepare('INSERT OR REPLACE INTO gh_seen VALUES(?,?)')
    keep.run(removal(installation, id), Date.now())
  }
  /** Hosts already linked to the installation get its new repositories without connecting again. An
   *  event doesn't say when it happened, so for one removed before, GitHub is asked if it is back. */
  protected noteAdded(installation: string, added: Repo[]) {
    const insert = this.db.prepare(`INSERT OR IGNORE INTO gh_repos
SELECT DISTINCT installation,?,?,org,account,machine FROM gh_repos WHERE installation=?`)
    const removed = this.db.prepare('SELECT at FROM gh_seen WHERE id=?')
    const back = added.flatMap(({ id, full_name }) => {
      const at = removed.get(removal(installation, id))?.at
      if (at === undefined) {
        insert.run(id, full_name, installation)
      }
      return at === undefined ? [] : [{ id, at }]
    })
    if (!back.length) {
      return
    }
    // A removal that comes while GitHub is asked changes `at`, and wins.
    const forget = this.db.prepare('DELETE FROM gh_seen WHERE id=? AND at=?')
    this.installationToken(installation)
      .then((token) => this.repositories('/installation/repositories', token))
      .then((listed) =>
        this.outbox.transaction(() => {
          for (const { id, at } of back) {
            const name = listed.find((r) => r.id === id)?.full_name
            if (name && forget.run(removal(installation, id), at).changes) {
              insert.run(id, name, installation)
            }
          }
        })
      )
      .catch(() => this.outbox.metrics?.inc('github_repositories_check_failed_total'))
  }
}
