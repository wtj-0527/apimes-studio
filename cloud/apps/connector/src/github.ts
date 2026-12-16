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
const closed = base.extend({
  repository: repo,
  number: z.number().int().positive(),
  sender: z.object({ id: numeric, login: z.string().max(39), type: z.string() }),
  pull_request: z.object({ merged: z.boolean(), title: z.string(), closed_at: z.iso.datetime() })
})
type Pull = z.infer<typeof closed>
class Full extends Error {}
export class GitHubApp extends GitHubAuth {
  constructor(
    box: Outbox,
    config: GitHubConfig,
    private wake: (owner: Owner) => void
  ) {
    super(box, config)
  }
  receive(raw: Buffer, h: IncomingHttpHeaders): Reply {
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
      kind !== 'pull_request'
    ) {
      return [202]
    }
    const payload = JSON.parse(raw.toString())
    const { action, installation } = base.parse(payload)
    try {
      return this.outbox.transaction<Reply>(() => {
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
        } else if (kind === 'pull_request' && action === 'closed') {
          return this.route(closed.parse(payload))
        }
        return [202]
      })
    } catch (error) {
      if (error instanceof Full) {
        return [503]
      }
      throw error
    }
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
  private route(p: Pull): Reply {
    const now = Date.now()
    const installation = p.installation.id
    const { id, name } = { id: p.repository.id, name: p.repository.full_name }
    const rows = this.db
      .prepare(`SELECT r.account,r.machine,l.user,h.hello FROM gh_repos r
JOIN gh_links l USING(account,machine) JOIN hosts h USING(account,machine)
WHERE r.installation=? AND r.repo=? AND r.name=? COLLATE NOCASE`)
      .all(installation, id, name)
    const ref = `github:${installation}:${id}`
    const subject = `${name}#${p.number}`
    const event = p.pull_request.merged ? 'pr_merged' : 'pr_closed'
    const occurredAt = Date.parse(p.pull_request.closed_at)
    const actorId = p.sender.id
    const text = p.pull_request.title.slice(0, CONNECTOR_LIMITS.maxTriggerTextLength)
    let count = 0
    for (const row of rows) {
      const owner: Owner = [String(row.account), String(row.machine)]
      const hello: ConnectorHelloRequest = JSON.parse(String(row.hello))
      if (
        !hello.sources.includes('github') ||
        !hello.features.includes('trigger') ||
        p.sender.type !== 'User'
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
              event,
              actorId,
              in: name,
              inRef: ref,
              subject,
              subjectRef: `${ref}:${p.number}`,
              text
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
        const key = [id, p.number, event, occurredAt].join(':')
        const digest = createHash('sha256')
          .update(JSON.stringify([key, rule.id, rule.automationId, bot.id]))
          .digest('hex')
        const delivery = ConnectorDeliverySchema.parse({
          deliveryId: `gh_${installation}_${id}_${digest}`,
          seq: now,
          kind: 'trigger',
          expiresAt: now + 86400000,
          conversation: { source: 'github', externalId: `${ref}:${p.number}` },
          automationId: rule.automationId,
          triggerId: rule.id,
          botId: bot.id,
          event: {
            key,
            actorId,
            actor: p.sender.login,
            fromOwner: actorId === row.user ? true : undefined,
            occurredAt,
            place: name,
            subject,
            text,
            url: `https://github.com/${name}/pull/${p.number}`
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
    return [202, { status: event, count }]
  }
}
