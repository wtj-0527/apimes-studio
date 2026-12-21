import { createPrivateKey, randomBytes, createHash } from 'node:crypto'
import { SignJWT } from 'jose'
import { z } from 'zod'
import {
  CONNECTOR_PATHS,
  ConnectorGitHubDefaultBotRequestSchema,
  ConnectorGitHubRepositoryRequestSchema,
  type ConnectorHelloRequest,
  CONNECTOR_CONNECT_LOOPBACK_PATH,
  ConnectorConnectRedeemRequestSchema,
  ConnectorConnectStartRequestSchema,
  GITHUB_LOGIN_PATTERN
} from '@apimes-cloud/connector-contract'
import { LAPSED_ACCOUNTS, type Outbox, type Owner } from './outbox.js'

export const root = CONNECTOR_PATHS.github
export class GitHubError extends Error {
  constructor(
    readonly status: number,
    readonly limited: boolean
  ) {
    super('GitHub request failed')
  }
}
export type Reply = [number, unknown?]
const token = () => randomBytes(32).toString('base64url')
const hash = (s: string) => createHash('sha256').update(s).digest('base64url')
export const numeric = z.number().int().positive().transform(String)
const login = z.string().regex(GITHUB_LOGIN_PATTERN)
const user = z.object({ id: numeric, login, name: z.string().nullable().optional() })
const installation = z.object({
  id: numeric,
  app_id: numeric,
  account: user,
  suspended_at: z.null()
})
export const repo = z.object({ id: numeric, full_name: z.string().regex(/^[\w.-]+\/[\w.-]+$/) })
type Grant = {
  userId: string
  login: string
  name: string
  installation: string
  accountLogin: string
  repositories: z.infer<typeof repo>[]
}
type Trip = {
  account: string
  machine: string
  port: number | null
  nonce: string | null
  workspace: string | null
  expires: number
}
export type GitHubConfig = {
  appId: string
  slug: string
  clientId: string
  clientSecret: string
  previous?: { secret: string; until: number }
  secret: string
  pem: string
  origin: string
  returnScheme?: 'apimes-studio' | 'orca'
  /** The login people @mention to ask a bot, without its @; unset, only `/<slug>` asks. */
  mention?: string
  /** `/actions`, when on: the only repositories and bots that may write, by numeric id and bot id. */
  actions?: { writeRepos: readonly string[]; writeBots: readonly string[] }
  request?: typeof fetch
}
export class GitHubAuth {
  protected get db() {
    return this.outbox.db
  }
  private signing
  private installUrl
  constructor(
    protected outbox: Outbox,
    protected config: GitHubConfig
  ) {
    this.signing = createPrivateKey(config.pem)
    if (this.signing.asymmetricKeyType !== 'rsa' || config.secret.length < 32) {
      throw new Error('Invalid GitHub credentials')
    }
    this.installUrl = `https://github.com/apps/${config.slug}/installations/new`
    this.db.exec(`
CREATE TABLE IF NOT EXISTS gh_trips(state TEXT PRIMARY KEY,account TEXT,machine TEXT,port INTEGER,nonce TEXT,workspace TEXT,expires INTEGER,grant_json TEXT,UNIQUE(account,machine));
CREATE TEMP TABLE IF NOT EXISTS gh_choices(choice TEXT PRIMARY KEY,trip TEXT,installation TEXT,user TEXT);
CREATE TABLE IF NOT EXISTS gh_defaults(account TEXT,machine TEXT,user TEXT,bot TEXT,PRIMARY KEY(account,machine,user));
CREATE TABLE IF NOT EXISTS gh_links(account TEXT,machine TEXT,user TEXT,login TEXT,PRIMARY KEY(account,machine));
CREATE TABLE IF NOT EXISTS gh_repos(installation TEXT,repo TEXT,name TEXT,org TEXT,account TEXT,machine TEXT,PRIMARY KEY(installation,repo,account,machine));
CREATE TABLE IF NOT EXISTS gh_rules(account TEXT,machine TEXT,installation TEXT,repo TEXT,user TEXT,bot TEXT,users TEXT,PRIMARY KEY(account,machine,installation,repo,user));
CREATE TRIGGER IF NOT EXISTS gh_remove_rule AFTER DELETE ON gh_repos BEGIN
 DELETE FROM deliveries WHERE account=OLD.account AND machine=OLD.machine AND id GLOB ('gh_' || OLD.installation || '_' || OLD.repo || '_ask_*');
 DELETE FROM gh_rules WHERE account=OLD.account AND machine=OLD.machine AND installation=OLD.installation AND repo=OLD.repo;
END;
CREATE INDEX IF NOT EXISTS gh_owner ON gh_repos(account,machine);
CREATE TABLE IF NOT EXISTS gh_seen(id TEXT PRIMARY KEY,at INTEGER);
CREATE INDEX IF NOT EXISTS gh_expiry ON gh_seen(at);
`)
  }
  sweep(now: number) {
    this.db.prepare('DELETE FROM gh_trips WHERE expires<=?').run(now)
    this.db.exec('DELETE FROM gh_choices WHERE trip NOT IN (SELECT state FROM gh_trips)')
    this.db.prepare('DELETE FROM gh_seen WHERE at<=?').run(now - 7 * 86400000)
    const before = this.outbox.purgeBefore(now)
    if (before !== null) {
      this.db.prepare(`DELETE FROM gh_repos WHERE account IN (${LAPSED_ACCOUNTS})`).run(before)
      this.db.prepare(`DELETE FROM gh_defaults WHERE account IN (${LAPSED_ACCOUNTS})`).run(before)
      const n = this.db
        .prepare(`DELETE FROM gh_links WHERE account IN (${LAPSED_ACCOUNTS})`)
        .run(before)
      if (n.changes) {
        console.info('purged github links', n.changes)
      }
    }
  }
  protected async api(
    path: string,
    bearer: string,
    init: {
      form?: URLSearchParams
      method?: 'POST' | 'PATCH' | 'DELETE'
      json?: unknown
      signal?: AbortSignal
    } = {}
  ) {
    const { form, json } = init
    const url = form
      ? 'https://github.com/login/oauth/access_token'
      : `https://api.github.com${path}`
    const response = await (this.config.request ?? fetch)(url, {
      method: form ? 'POST' : (init.method ?? 'GET'),
      body: form ?? (json === undefined ? undefined : JSON.stringify(json)),
      redirect: 'error',
      signal: init.signal ?? AbortSignal.timeout(8000),
      headers: {
        accept: 'application/json',
        ...(json === undefined ? {} : { 'content-type': 'application/json' }),
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {})
      }
    })
    if (!response.ok) {
      throw new GitHubError(
        response.status,
        response.status === 429 ||
          (response.status === 403 &&
            (response.headers.has('retry-after') ||
              response.headers.get('x-ratelimit-remaining') === '0'))
      )
    }
    return response.status === 204 ? null : response.json()
  }
  private appJwt() {
    return new SignJWT()
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(this.config.appId)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 60)
      .setExpirationTime('5m')
      .sign(this.signing)
  }
  private tokens = new Map<string, { token: string; until: number }>()
  /** An installation token, kept until 10 minutes before GitHub expires it. */
  protected async installationToken(id: string, signal?: AbortSignal) {
    const kept = this.tokens.get(id)
    if (kept && kept.until > Date.now()) {
      return kept.token
    }
    const { token, expires_at } = z
      .object({ token: z.string().min(1), expires_at: z.iso.datetime() })
      .parse(
        await this.api(`/app/installations/${id}/access_tokens`, await this.appJwt(), {
          method: 'POST',
          signal
        })
      )
    this.tokens.set(id, { token, until: Date.parse(expires_at) - 600000 })
    return token
  }
  private scoped = new Map<string, { token: string; until: number }>()
  /** A token that writes only one repository's issues, whatever the installation itself may do. */
  protected async issueWriteToken(id: string, repository: string, signal?: AbortSignal) {
    const key = `${id}:${repository}`
    const kept = this.scoped.get(key)
    if (kept && kept.until > Date.now()) {
      return kept.token
    }
    const { token, expires_at } = z
      .object({ token: z.string().min(1), expires_at: z.iso.datetime() })
      .parse(
        await this.api(`/app/installations/${id}/access_tokens`, await this.appJwt(), {
          method: 'POST',
          json: {
            repository_ids: [Number(repository)],
            permissions: { issues: 'write', metadata: 'read' }
          },
          signal
        })
      )
    this.scoped.set(key, { token, until: Date.parse(expires_at) - 600000 })
    return token
  }
  private authorize(state: string) {
    const url = new URL('https://github.com/login/oauth/authorize')
    url.searchParams.set('client_id', this.config.clientId)
    url.searchParams.set('redirect_uri', `${this.config.origin}${root}/callback`)
    url.searchParams.set('state', state)
    return url.href
  }

  private rotate(state: string, next: string) {
    return this.db
      .prepare('UPDATE gh_trips SET state=? WHERE state=? AND expires>? AND grant_json IS NULL')
      .run(hash(next), state, Date.now()).changes
  }

  private async installations(access: string, workspace: string | null) {
    const entry = installation.extend({ suspended_at: z.string().nullable() })
    const found = new Map<string, string>()
    let count = 0
    for (let page = 1; page <= 10; page++) {
      const list = z
        .object({
          total_count: z.number().int().nonnegative().max(1000),
          installations: z.array(entry)
        })
        .parse(await this.api(`/user/installations?per_page=100&page=${page}`, access))
      for (const item of list.installations) {
        if (
          item.app_id === this.config.appId &&
          item.suspended_at === null &&
          (!workspace || workspace.toLowerCase() === item.account.login.toLowerCase())
        ) {
          found.set(item.id, item.account.login)
        }
      }
      count += list.installations.length
      if (count === list.total_count) {
        return found
      }
      if (!list.installations.length) {
        break
      }
    }
    throw new Error('Incomplete installation list')
  }

  private async grant(
    code: string,
    requested: string | null,
    state: string,
    trip: Trip,
    expectedUser?: string
  ): Promise<
    Grant | { error: string } | { redirect: string } | { choices: { login: string; url: string }[] }
  > {
    const { clientId, clientSecret, origin, appId } = this.config
    const form = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: `${origin}${root}/callback`
    })
    let stage = 'github_oauth'
    try {
      const access = z
        .object({ access_token: z.string().min(1) })
        .parse(await this.api('', '', { form })).access_token
      stage = 'github_identity'
      const me = user.parse(await this.api('/user', access))
      if (expectedUser && me.id !== expectedUser) {
        return { error: 'github_identity' }
      }
      stage = 'github_installation'
      const available = await this.installations(access, trip.workspace)
      if (!requested && !available.size) {
        const next = `${token()}.install.${me.id}`
        if (!this.rotate(state, next)) {
          throw new Error('Expired')
        }
        return { redirect: `${this.installUrl}?state=${next}` }
      }
      if (!requested && available.size > 1) {
        const next = token()
        if (!this.rotate(state, next)) {
          throw new Error('Expired')
        }
        const save = this.db.prepare('INSERT INTO gh_choices VALUES(?,?,?,?)')
        const choices = Array.from(available, ([id, login]) => {
          const choice = token()
          save.run(hash(choice), hash(next), id, me.id)
          return { login, url: this.authorize(choice) }
        })
        return { choices }
      }
      const id = requested ?? available.keys().next().value
      if (!id || !available.has(id)) {
        return { error: 'github_installation' }
      }
      const jwt = await this.appJwt()
      const info = installation.parse(await this.api(`/app/installations/${id}`, jwt))
      if (info.id !== id || info.app_id !== appId) {
        throw new Error('Wrong app')
      }
      stage = 'github_repositories'
      const repositories: z.infer<typeof repo>[] = []
      for (let page = 1; page <= 10; page++) {
        const list = z
          .object({ repositories: z.array(repo), total_count: z.number().int().max(1000) })
          .parse(
            await this.api(
              `/user/installations/${id}/repositories?per_page=100&page=${page}`,
              access
            )
          )
        repositories.push(...list.repositories)
        if (repositories.length === list.total_count) {
          break
        }
        if (!list.repositories.length || page === 10) {
          throw new Error('Incomplete repository list')
        }
      }
      if (!repositories.length) {
        return { error: 'github_repositories' }
      }
      return {
        userId: me.id,
        login: me.login,
        name: me.name ?? me.login,
        installation: id,
        accountLogin: info.account.login,
        repositories
      }
    } catch {
      return { error: stage }
    }
  }
  async callback(
    query: URLSearchParams
  ): Promise<string | null | { choices: { login: string; url: string }[] }> {
    const rawState = query.get('state') ?? ''
    const choice = this.db
      .prepare('SELECT * FROM gh_choices WHERE choice=?')
      .get(hash(rawState)) as { trip: string; installation: string; user: string } | undefined
    const state = choice?.trip ?? hash(rawState)
    const trip = this.db
      .prepare('SELECT * FROM gh_trips WHERE state=? AND grant_json IS NULL AND expires>?')
      .get(state, Date.now()) as Trip | undefined
    if (!trip) {
      return null
    }
    const code = query.get('code')
    // A setup URL can precede OAuth. Bind the installation to a fresh, single-use state.
    const [, step, expectedUser] = rawState.split('.')
    const bound = choice?.installation ?? (step === 'install' ? undefined : step)
    const installationId = bound ?? query.get('installation_id')
    if (
      !bound &&
      !code &&
      !query.has('error') &&
      query.get('setup_action') !== 'request' &&
      installationId &&
      /^\d{1,20}$/.test(installationId)
    ) {
      const next = [token(), installationId, expectedUser].filter(Boolean).join('.')
      return this.rotate(state, next) ? this.authorize(next) : null
    }
    const grant =
      query.has('error') || query.get('setup_action') === 'request'
        ? { error: 'github_approval' }
        : (installationId !== null && !/^\d{1,20}$/.test(installationId)) ||
            (step === 'install' && !installationId)
          ? { error: 'github_installation' }
          : !code
            ? { error: 'github_code' }
            : await this.grant(code, installationId, state, trip, choice?.user ?? expectedUser)
    if ('redirect' in grant) {
      return grant.redirect
    }
    if ('choices' in grant) {
      return grant
    }
    const outcome =
      !('error' in grant) &&
      trip.workspace &&
      trip.workspace.toLowerCase() !== grant.accountLogin.toLowerCase()
        ? { error: 'github_installation' }
        : grant
    const result = token()
    if (
      !this.db
        .prepare('UPDATE gh_trips SET state=?,grant_json=? WHERE state=? AND expires>?')
        .run(hash(result), JSON.stringify(outcome), state, Date.now()).changes
    ) {
      return null
    }
    return trip.port
      ? `http://127.0.0.1:${trip.port}${CONNECTOR_CONNECT_LOOPBACK_PATH}?r=${result}&n=${
          trip.nonce
        }`
      : `${this.config.returnScheme ?? 'apimes-studio'}://github/link?t=${result}`
  }
  protected get command() {
    return `/${this.config.slug}`
  }

  protected defaultBot(owner: Owner, user: string) {
    const value = this.db
      .prepare('SELECT bot FROM gh_defaults WHERE account=? AND machine=? AND user=?')
      .get(...owner, user)
    return value ? String(value.bot) : null
  }

  private eligible(owner: Owner, id: string, installation?: string) {
    const host = this.db
      .prepare('SELECT hello FROM hosts WHERE account=? AND machine=?')
      .get(...owner)
    if (!host) {
      return false
    }
    const hello: ConnectorHelloRequest = JSON.parse(String(host.hello))
    const bot = hello.bots?.find((b) => b.id === id)
    return (
      hello.sources.includes('github') &&
      bot &&
      !bot.paused &&
      bot.sharedAppWorkspaces?.some(
        (w) =>
          w.source === 'github' &&
          (!installation || w.workspaceId === installation) &&
          this.db
            .prepare('SELECT 1 FROM gh_repos WHERE account=? AND machine=? AND installation=?')
            .get(...owner, w.workspaceId)
      )
    )
  }

  manage(owner: Owner, method: string, url: URL, input: unknown): Reply {
    const path = url.pathname
    if (method === 'POST' && path === `${root}/connect`) {
      const q = ConnectorConnectStartRequestSchema.parse(input)
      const state = token()
      this.db
        .prepare('INSERT OR REPLACE INTO gh_trips VALUES(?,?,?,?,?,?,?,NULL)')
        .run(
          hash(state),
          ...owner,
          q.loopbackPort ?? null,
          q.loopbackNonce ?? null,
          q.addAccess?.workspace ?? null,
          Date.now() + 600000
        )
      return [200, { authorizeUrl: this.authorize(state) }]
    }
    if (method === 'POST' && path === `${root}/connect/redeem`) {
      const state = hash(ConnectorConnectRedeemRequestSchema.parse(input).result)
      const row = this.db
        .prepare('SELECT * FROM gh_trips WHERE state=? AND expires>?')
        .get(state, Date.now())
      if (!row?.grant_json) {
        return [409, { error: 'expired' }]
      }
      if (row.account !== owner[0] || row.machine !== owner[1]) {
        return [409, { error: 'wrong_account' }]
      }
      const grant: Grant | { error: string } = JSON.parse(String(row.grant_json))
      this.db.prepare('DELETE FROM gh_trips WHERE state=?').run(state)
      if ('error' in grant) {
        return [409, { error: grant.error }]
      }
      const previous = this.db
        .prepare('SELECT user FROM gh_links WHERE account=? AND machine=?')
        .get(...owner)
      if (previous?.user !== grant.userId) {
        this.unlink(owner)
      }
      this.db
        .prepare('INSERT OR REPLACE INTO gh_links VALUES(?,?,?,?)')
        .run(...owner, grant.userId, grant.login)
      this.db
        .prepare(
          'DELETE FROM gh_repos WHERE account=? AND machine=? AND installation=? AND repo NOT IN (SELECT value FROM json_each(?))'
        )
        .run(...owner, grant.installation, JSON.stringify(grant.repositories.map((r) => r.id)))
      const insert = this.db.prepare(
        'INSERT INTO gh_repos VALUES(?,?,?,?,?,?) ON CONFLICT DO UPDATE SET name=excluded.name,org=excluded.org'
      )
      for (const item of grant.repositories) {
        insert.run(grant.installation, item.id, item.full_name, grant.accountLogin, ...owner)
      }
      return [
        200,
        {
          identity: { userId: grant.userId, name: grant.name, handle: grant.login },
          install: 'installed'
        }
      ]
    }
    const account =
      this.db
        .prepare('SELECT user userId,login FROM gh_links WHERE account=? AND machine=?')
        .get(...owner) ?? null
    if (method === 'PUT' && path === `${root}/repository-rule`) {
      const parsed = ConnectorGitHubRepositoryRequestSchema.safeParse(input)
      if (!parsed.success) {
        return [400, { error: 'invalid_request' }]
      }
      const { userId, installationId, repoId, rule } = parsed.data
      const scope = [...owner, installationId, repoId]
      if (
        account?.userId !== userId ||
        !this.db
          .prepare(
            'SELECT 1 FROM gh_repos WHERE account=? AND machine=? AND installation=? AND repo=?'
          )
          .get(...scope)
      ) {
        return [409, { error: 'wrong_account' }]
      }
      if (rule && !this.eligible(owner, rule.botId, installationId)) {
        return [409, { error: 'github_bot_unavailable' }]
      }
      this.outbox.transaction(() => {
        this.db
          .prepare(
            'DELETE FROM gh_rules WHERE account=? AND machine=? AND installation=? AND repo=? AND user=?'
          )
          .run(...scope, userId)
        if (rule) {
          this.db
            .prepare('INSERT INTO gh_rules VALUES(?,?,?,?,?,?,?)')
            .run(
              ...scope,
              userId,
              rule.botId,
              JSON.stringify([...new Set(rule.userIds)].filter((id) => id !== userId))
            )
        }
        this.db
          .prepare(`DELETE FROM deliveries WHERE account=? AND machine=? AND id GLOB ? AND state!='done'
AND json_extract(body,'$.asker.role')='member' AND (json_extract(body,'$.placeId')!=? OR json_extract(body,'$.asker.userId') NOT IN (SELECT value FROM json_each(?)))`)
          .run(
            ...owner,
            `gh_${installationId}_${repoId}_ask_*`,
            Buffer.from(JSON.stringify(['bot', rule?.botId])).toString('base64url'),
            JSON.stringify(rule?.userIds ?? [])
          )
      })
      return [204]
    }
    if (method === 'PUT' && path === `${root}/default-bot`) {
      const parsed = ConnectorGitHubDefaultBotRequestSchema.safeParse(input)
      if (!parsed.success) {
        return [400, { error: 'invalid_request' }]
      }
      const { botId, userId } = parsed.data
      if (!account || account.userId !== userId) {
        return [409, { error: 'wrong_account' }]
      }
      if (botId === null) {
        this.db
          .prepare('DELETE FROM gh_defaults WHERE account=? AND machine=? AND user=?')
          .run(...owner, userId)
      } else {
        if (!this.eligible(owner, botId)) {
          return [409, { error: 'github_bot_unavailable' }]
        }
        this.db
          .prepare('INSERT OR REPLACE INTO gh_defaults VALUES(?,?,?,?)')
          .run(...owner, userId, botId)
      }
      return [204]
    }
    if (method === 'GET' && path === `${root}/state`) {
      const rows = this.db
        .prepare(
          'SELECT installation,org,name,repo,bot,users FROM gh_repos LEFT JOIN gh_rules USING(account,machine,installation,repo) WHERE account=? AND machine=? AND (user IS NULL OR user=?)'
        )
        .all(...owner, String(account?.userId))
      const installations = Object.entries(
        Object.groupBy(rows, (row) => String(row.installation))
      ).map(([installationId, items]) => ({
        installationId,
        accountLogin: items?.[0]?.org,
        repositories: items?.map((r) => ({
          fullName: r.name,
          repoId: r.repo,
          rule: r.bot ? { botId: r.bot, userIds: JSON.parse(String(r.users)) } : null
        }))
      }))
      const saved = account && this.defaultBot(owner, String(account.userId))
      return [
        200,
        {
          installUrl: this.installUrl,
          account,
          installations,
          commentCommand: this.command,
          ...(this.config.mention ? { mentionCommand: `@${this.config.mention}` } : {}),
          // A bot's GitHub row may name the repositories it answers in (its hello's `repos`).
          repoScopes: true,
          defaultBotId: saved && this.eligible(owner, saved) ? saved : null
        }
      ]
    }
    if (
      method === 'DELETE' &&
      path === `${root}/link` &&
      (!url.searchParams.has('userId') || url.searchParams.get('userId') === account?.userId)
    ) {
      this.unlink(owner)
      return [204]
    }
    return [404]
  }
  private unlink(owner: Owner) {
    this.db
      .prepare("DELETE FROM deliveries WHERE account=? AND machine=? AND id GLOB 'gh_*'")
      .run(...owner)
    this.db.prepare('DELETE FROM gh_trips WHERE account=? AND machine=?').run(...owner)
    this.db.prepare('DELETE FROM gh_defaults WHERE account=? AND machine=?').run(...owner)
    this.db.prepare('DELETE FROM gh_links WHERE account=? AND machine=?').run(...owner)
    this.db.prepare('DELETE FROM gh_repos WHERE account=? AND machine=?').run(...owner)
  }
}
