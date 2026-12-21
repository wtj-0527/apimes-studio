import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHmac, generateKeyPairSync } from 'node:crypto'
import { expect, it } from 'vitest'
import { ConnectorHelloRequestSchema } from '@apimes-cloud/connector-contract'
import { Outbox, type Owner } from '../src/outbox.js'
import { GitHubApp } from '../src/github.js'
import { root } from '../src/github-auth.js'

const repository = { id: 20, full_name: 'wtj-0527/apimes-studio' }
const account = { login: 'wtj-0527', id: 7 }
const secret = 'local test key'.repeat(4)
const pem = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString()
type Suite = {
  id: number
  status: string
  conclusion: string | null
  latest_check_runs_count?: number
  app?: { name: string }
}

/** A host linked to installation 10 through the real connect flow, with GitHub's API answered by
 *  `checkSuites` for the commit's suites. */
async function linked(
  checkSuites: () => Suite[] = () => [],
  file = ':memory:',
  mention?: string
) {
  const db = new Outbox(file)
  const previous = { secret: crypto.randomUUID(), until: Date.now() + 60000 }
  const calls: string[] = []
  const answers: string[] = []
  const installed = { id: 10, app_id: 123, suspended_at: null as string | null, account }
  const available = [installed]
  const repositories = [repository]
  const create = (store: Outbox) =>
    new GitHubApp(
      store,
      {
        appId: '123',
        slug: 'test-app',
        clientId: 'client',
        clientSecret: 'secret',
        secret,
        previous,
        pem,
        origin: 'https://connector.apimes.com',
        ...(mention ? { mention } : {}),
        request: async (url, init) => {
          const path = new URL(String(url)).pathname
          calls.push(`${init?.method ?? 'GET'} ${path}`)
          if (init?.method === 'POST' && path.endsWith('/comments')) {
            answers.push(JSON.parse(String(init.body)).body)
            return Response.json({ id: 1 }, { status: 201 })
          }
          switch (path) {
            case '/login/oauth/access_token':
              return Response.json({ access_token: 'test' })
            case '/app/installations/10':
              return Response.json({ id: 10, app_id: 123, suspended_at: null, account })
            case '/app/installations/10/access_tokens':
              return Response.json({ token: 'inst', expires_at: '2999-01-01T00:00:00Z' })
            case '/user/installations': {
              const page = Number(new URL(String(url)).searchParams.get('page'))
              return Response.json({
                total_count: available.length,
                installations: available.slice(page - 1, page)
              })
            }
            case '/user':
              return Response.json(account)
            case '/user/installations/10/repositories': {
              const page = Number(new URL(String(url)).searchParams.get('page'))
              return Response.json({
                total_count: repositories.length,
                repositories: repositories.slice(page - 1, page)
              })
            }
            case `/repos/${repository.full_name}/commits/${'a'.repeat(40)}/check-suites`: {
              const list = checkSuites()
              return Response.json({ total_count: list.length, check_suites: list })
            }
            default:
              throw new Error('Unexpected GitHub request')
          }
        }
      },
      () => {}
    )
  const app = create(db)
  const a: Owner = ['7', 'host']
  const others: Owner[] = [
    ['8', 'host'],
    ['7', 'other']
  ]
  const manage = (owner: Owner, path: string, data?: object) =>
    db.transaction(() =>
      app.manage(owner, data ? 'POST' : 'GET', new URL(root + path, 'https://localhost'), data)
    )
  const start = manage(a, '/connect', { v: 1 })[1] as { authorizeUrl: string }
  const page = new URL(start.authorizeUrl)
  expect(page.origin + page.pathname).toBe('https://github.com/login/oauth/authorize')
  const query = page.searchParams
  query.set('code', 'abc')
  const callback = await app.callback(query)
  const link = new URL(String(callback))
  expect(`${link.protocol}//${link.host}${link.pathname}`).toBe('apimes-studio://github/link')
  const redeem = { v: 1, result: link.searchParams.get('t') }
  for (const other of others) {
    expect(manage(other, '/connect/redeem', redeem)[0]).toBe(409)
  }
  expect(manage(a, '/connect/redeem', redeem)[0]).toBe(200)
  expect(manage(a, '/connect/redeem', redeem)[0]).toBe(409)
  const hello = (events: { event: string; subject?: string }[], owners = [a, ...others]) => {
    const h = ConnectorHelloRequestSchema.parse({
      v: 1,
      contract: 1,
      hostName: 'test',
      runtime: 'desktop',
      platform: 'mac',
      orcaVersion: 'test',
      features: ['trigger'],
      sources: ['github'],
      promptKinds: [],
      bots: [
        {
          id: 'bot',
          handle: 'reviewer',
          agent: 'test',
          name: 'Bot',
          members: [],
          paused: false,
          sharedAppWorkspaces: [{ source: 'github', workspaceId: '10', members: [] }]
        }
      ],
      triggers: events.map(({ event, subject }) => ({
        id: event,
        event,
        source: 'github',
        automationId: event,
        botId: 'bot',
        graceMinutes: 10,
        in: ['github:10:20'],
        ...(subject ? { subject } : {})
      }))
    })
    h.bots?.push({ ...h.bots[0]!, id: 'second', handle: 'other' })
    for (const owner of owners) {
      db.hello(owner, h)
    }
  }
  const send = (id: string, payload: object, event: string, key = secret) => {
    const raw = Buffer.from(JSON.stringify(payload))
    return app.receive(raw, {
      'x-github-event': event,
      'x-github-delivery': id,
      'x-hub-signature-256': `sha256=${createHmac('sha256', key).update(raw).digest('hex')}`
    })
  }
  // Each poll leases what it returns, so each call returns only what was queued since the last.
  const polled = (owner = a) =>
    (db.poll(owner, 1, Date.now())?.deliveries ?? []).flatMap((d) =>
      d.kind === 'trigger' ? [d] : []
    )
  const queued = (owner = a) => polled(owner).map((d) => d.automationId)
  return {
    available,
    repositories,
    installed,
    create,
    db,
    app,
    a,
    others,
    manage,
    hello,
    send,
    queued,
    polled,
    previous,
    calls,
    answers
  }
}

it('returns the one-time GitHub grant only to the latest local listener', async () => {
  const { db, app, manage, a } = await linked()
  try {
    const start = (port: number, nonce: string) => {
      const response = manage(a, '/connect', {
        v: 1,
        loopbackPort: port,
        loopbackNonce: nonce
      })[1] as { authorizeUrl: string }
      const query = new URL(response.authorizeUrl).searchParams
      query.set('installation_id', '10')
      query.set('code', 'abc')
      return query
    }
    const stale = start(4123, 'a'.repeat(43))
    const current = start(4567, 'b'.repeat(43))
    expect(await app.callback(stale)).toBeNull()
    const target = new URL(String(await app.callback(current)))
    expect(target.origin + target.pathname).toBe('http://127.0.0.1:4567/connector/done')
    expect(target.searchParams.get('n')).toBe('b'.repeat(43))
    expect(manage(a, '/connect/redeem', { v: 1, result: target.searchParams.get('r') })[0]).toBe(
      200
    )
    expect(await app.callback(current)).toBeNull()
  } finally {
    db.close()
  }
})

it('binds a single-use grant and signed PR deliveries to the authorized host and repository', async () => {
  const { db, a, others, manage, hello, send, queued, previous } = await linked()
  try {
    hello([{ event: 'pr_closed' }, { event: 'pr_merged' }])
    const payload = {
      action: 'closed',
      installation: { id: 10 },
      repository,
      number: 9,
      sender: { ...account, type: 'User' },
      pull_request: { merged: true, title: 'Test', closed_at: '2026-12-01T01:00:00Z' }
    }
    expect((await send('ping', payload, 'ping', previous.secret))[0]).toBe(202)
    previous.until = 0
    expect((await send('ping', payload, 'ping', previous.secret))[0]).toBe(401)
    expect((await send('one', payload, 'pull_request', 'wrong'))[0]).toBe(401)
    expect(
      (
        await send('other', { ...payload, repository: { ...repository, id: 21 } }, 'pull_request')
      )[1]
    ).toMatchObject({ count: 0 })
    expect((await send('one', payload, 'pull_request'))[1]).toEqual({
      status: 'pr_merged',
      count: 1
    })
    expect((await send('one', payload, 'pull_request'))[1]).toEqual({ status: 'duplicate' })
    expect(
      (
        await send(
          'two',
          { ...payload, pull_request: { ...payload.pull_request, merged: false } },
          'pull_request'
        )
      )[1]
    ).toEqual({ status: 'pr_closed', count: 1 })
    expect(queued()).toEqual(['pr_merged', 'pr_closed'])
    for (const other of others) {
      expect(db.poll(other, 1, Date.now())?.deliveries).toEqual([])
      expect(manage(other, '/state')[1]).toMatchObject({ account: null, installations: [] })
    }
    await send('delete', { action: 'deleted', installation: { id: 10 } }, 'installation')
    expect(manage(a, '/state')[1]).toMatchObject({ installations: [] })
    expect((await send('after', payload, 'pull_request'))[1]).toMatchObject({ count: 0 })
  } finally {
    db.close()
  }
})

it("wakes on others' issues, comments and reviews, never the owner's or a bot's", async () => {
  const { db, hello, send, polled } = await linked()
  try {
    hello(['issue_opened', 'comment', 'review', 'review_comment'].map((event) => ({ event })))
    const stranger = { login: 'reviewer', id: 99, type: 'User' }
    const at = '2026-12-01T01:00:00Z'
    const inRepo = { installation: { id: 10 }, repository, sender: stranger }
    const comment = {
      id: 501,
      body: 'Please rename this',
      html_url: 'https://github.com/x',
      created_at: at
    }
    const issueComment = { ...inRepo, action: 'created', issue: { number: 9 }, comment }
    const review = {
      ...inRepo,
      action: 'submitted',
      pull_request: { number: 9 },
      review: {
        id: 601,
        body: 'No',
        state: 'CHANGES_REQUESTED',
        html_url: 'https://github.com/r',
        submitted_at: at
      }
    }
    const reviewComment = { ...inRepo, action: 'created', pull_request: { number: 9 }, comment }
    const issue = {
      ...inRepo,
      action: 'opened',
      issue: {
        number: 12,
        title: 'Crash',
        body: 'On launch',
        html_url: 'https://github.com/i',
        created_at: at
      }
    }
    const count = async (id: string, payload: object, event: string) =>
      ((await send(id, payload, event))[1] as { count?: number } | undefined)?.count
    // The owner, as whom the bot acts on GitHub, and bots never wake it.
    expect(
      await count('own', { ...issueComment, sender: { ...account, type: 'User' } }, 'issue_comment')
    ).toBe(0)
    expect(
      await count('bot', { ...issueComment, sender: { ...stranger, type: 'Bot' } }, 'issue_comment')
    ).toBe(0)
    expect(
      await count(
        'bare',
        { ...review, review: { ...review.review, state: 'commented', body: '' } },
        'pull_request_review'
      )
    ).toBeUndefined()
    expect(
      await count('edit', { ...issueComment, action: 'edited' }, 'issue_comment')
    ).toBeUndefined()
    expect(
      await count('own-issue', { ...issue, sender: { ...account, type: 'User' } }, 'issues')
    ).toBe(0)
    expect(await count('i', issue, 'issues')).toBe(1)
    expect(await count('c', issueComment, 'issue_comment')).toBe(1)
    expect(await count('r', review, 'pull_request_review')).toBe(1)
    expect(await count('rc', reviewComment, 'pull_request_review_comment')).toBe(1)
    expect(
      polled().map((d) => [d.automationId, d.event.key, d.event.subject, d.event.text])
    ).toEqual([
      ['issue_opened', '20:12:issue_opened:12', 'wtj-0527/apimes-studio#12', 'Crash\n\nOn launch'],
      ['comment', '20:9:comment:501', 'wtj-0527/apimes-studio#9', 'Please rename this'],
      ['review', '20:9:review:601', 'wtj-0527/apimes-studio#9', 'changes_requested: No'],
      [
        'review_comment',
        '20:9:review_comment:501',
        'wtj-0527/apimes-studio#9',
        'Please rename this'
      ]
    ])
  } finally {
    db.close()
  }
})

it("hears a commit's CI once: failed on the first failure, finished when every suite is", async () => {
  const sha = 'a'.repeat(40)
  let suites: Suite[] = []
  const { db, hello, send, polled, calls } = await linked(() => suites)
  try {
    const subject = 'wtj-0527/apimes-studio#9'
    const app = { name: 'GitHub Actions' }
    hello(['ci_failed', 'ci_passed', 'ci_finished'].map((event) => ({ event, subject })))
    const done = (id: number, conclusion: string, head = sha) => ({
      action: 'completed',
      installation: { id: 10 },
      repository,
      sender: { login: 'github-actions[bot]', id: 41898282, type: 'Bot' },
      check_suite: {
        id,
        head_sha: sha,
        status: 'completed',
        conclusion,
        updated_at: '2026-12-01T01:00:00Z',
        app: { name: 'GitHub Actions' },
        pull_requests: [{ number: 9, head: { sha: head } }]
      }
    })
    // A run the PR's newer head made stale reads nothing from GitHub and wakes no one.
    expect((await send('stale', done(1, 'cancelled', 'b'.repeat(40)), 'check_suite'))[1]).toEqual({
      status: 'ci',
      count: 0
    })
    expect(calls.some((c) => c.includes('check-suites'))).toBe(false)
    suites = [
      { id: 1, status: 'completed', conclusion: 'failure', latest_check_runs_count: 3, app },
      { id: 2, status: 'in_progress', conclusion: null, latest_check_runs_count: 1, app },
      // Made but never run: never waited for.
      { id: 3, status: 'queued', conclusion: null, latest_check_runs_count: 0 }
    ]
    expect((await send('s1', done(1, 'failure'), 'check_suite'))[1]).toEqual({
      status: 'ci',
      count: 1
    })
    // Suite 2 finishes at once with a second webhook racing it; GitHub's list still says it runs.
    expect((await send('s2', done(2, 'success'), 'check_suite'))[1]).toEqual({
      status: 'ci',
      count: 1
    })
    suites[1] = { ...suites[1]!, status: 'completed', conclusion: 'success' }
    expect((await send('s2-again', done(2, 'success'), 'check_suite'))[1]).toEqual({
      status: 'ci',
      count: 0
    })
    expect(polled().map((d) => [d.automationId, d.event.text])).toEqual([
      ['ci_failed', 'GitHub Actions failure'],
      ['ci_finished', 'result=failed\nGitHub Actions failure']
    ])
    // A rerun that passes on the same commit is a new result.
    suites[0] = { ...suites[0]!, conclusion: 'success' }
    expect((await send('s1-rerun', done(1, 'success'), 'check_suite'))[1]).toEqual({
      status: 'ci',
      count: 2
    })
    expect(polled().map((d) => d.automationId)).toEqual(['ci_finished', 'ci_passed'])
    expect(
      calls.filter((c) => c.startsWith('POST /app/installations/10/access_tokens'))
    ).toHaveLength(1)
  } finally {
    db.close()
  }
})

it('keeps the last authorized repositories and event rules across a failed reconnect and restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'github-restart-'))
  try {
    const file = join(dir, 'connector.sqlite')
    const { create, db, app, manage, a, hello } = await linked(undefined, file)
    try {
      hello([{ event: 'pr_merged' }], [a])
      for (const [params, error] of [
        [{}, 'github_code'],
        [{ installation_id: '11', code: 'test' }, 'github_installation'],
        [{ error: 'access_denied' }, 'github_approval']
      ] as const) {
        const start = manage(a, '/connect', {
          v: 1,
          loopbackPort: 4567,
          loopbackNonce: 'b'.repeat(43)
        })[1] as { authorizeUrl: string }
        const query = new URL(start.authorizeUrl).searchParams
        for (const [key, value] of Object.entries(params)) {
          query.set(key, value)
        }
        const target = new URL(String(await app.callback(query)))
        expect(target.origin).toBe('http://127.0.0.1:4567')
        const redeem = { v: 1, result: target.searchParams.get('r') }
        expect(manage(a, '/connect/redeem', redeem)).toEqual([409, { error }])
        expect(manage(a, '/connect/redeem', redeem)).toEqual([409, { error: 'expired' }])
      }
    } finally {
      db.close()
    }
    const reopened = new Outbox(file)
    try {
      const app = create(reopened)
      expect(
        app.manage(a, 'GET', new URL(`${root}/state`, 'https://localhost'), undefined)[1]
      ).toMatchObject({
        account: { userId: '7', login: 'wtj-0527' },
        installations: [
          { installationId: '10', repositories: [{ fullName: 'wtj-0527/apimes-studio' }] }
        ]
      })
      const row = reopened.db
        .prepare('SELECT hello FROM hosts WHERE account=? AND machine=?')
        .get(...a)
      expect(JSON.parse(String(row?.hello)).triggers).toMatchObject([
        { event: 'pr_merged', botId: 'bot', in: ['github:10:20'] }
      ])
    } finally {
      reopened.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('binds an installation-only callback to one OAuth continuation and rejects a stale return', async () => {
  const { db, app, manage, a } = await linked()
  try {
    const start = manage(a, '/connect', { v: 1 })[1] as { authorizeUrl: string }
    const install = new URL(start.authorizeUrl).searchParams
    install.set('installation_id', '10')
    const next = new URL(String(await app.callback(install)))
    expect(next.origin + next.pathname).toBe('https://github.com/login/oauth/authorize')
    expect(await app.callback(install)).toBeNull()
    const oauth = new URLSearchParams({
      state: String(next.searchParams.get('state')),
      code: 'test'
    })
    const forged = new URLSearchParams(oauth)
    forged.set('state', String(oauth.get('state')).replace(/\.10$/, '.11'))
    expect(await app.callback(forged)).toBeNull()
    const target = new URL(String(await app.callback(oauth)))
    expect(manage(a, '/connect/redeem', { v: 1, result: target.searchParams.get('t') })[0]).toBe(
      200
    )
    expect(await app.callback(oauth)).toBeNull()
  } finally {
    db.close()
  }
})

it('paginates OAuth installations and repos, binds a choice and rejects its replay', async () => {
  const { db, app, manage, a, available, installed, repositories } = await linked()
  try {
    available.unshift(
      { ...installed, id: 22, app_id: 999 },
      { ...installed, id: 23, suspended_at: '2026-01-01' }
    )
    available.push({ ...installed, id: 30, account: { id: 30, login: 'other' } })
    repositories.push({ id: 21, full_name: 'wtj-0527/second' })
    const start = manage(a, '/connect', { v: 1 })[1] as { authorizeUrl: string }
    const oauth = (url: string) => {
      const query = new URL(url).searchParams
      query.set('code', 'abc')
      return app.callback(query)
    }
    const picker = await oauth(start.authorizeUrl)
    if (!picker || typeof picker === 'string') {
      throw new Error('Expected installation choice')
    }
    expect(picker.choices.map((c) => c.login)).toEqual(['wtj-0527', 'other'])
    const result = new URL(String(await oauth(picker.choices[0]!.url)))
    expect(manage(a, '/connect/redeem', { v: 1, result: result.searchParams.get('t') })[0]).toBe(
      200
    )
    expect(manage(a, '/state')[1]).toMatchObject({
      installations: [
        {
          installationId: '10',
          repositories: [{ fullName: 'wtj-0527/apimes-studio' }, { fullName: 'wtj-0527/second' }]
        }
      ]
    })
    expect(await oauth(picker.choices[1]!.url)).toBeNull()
  } finally {
    db.close()
  }
})

it('offers installation only after OAuth finds no match and rotates the state', async () => {
  const { db, app, manage, a, available } = await linked()
  try {
    available.length = 0
    const start = manage(a, '/connect', { v: 1 })[1] as { authorizeUrl: string }
    const query = new URL(start.authorizeUrl).searchParams
    query.set('code', 'abc')
    const install = new URL(String(await app.callback(query)))
    expect(install.origin + install.pathname).toBe(
      'https://github.com/apps/test-app/installations/new'
    )
    expect(await app.callback(query)).toBeNull()
  } finally {
    db.close()
  }
})

it('scopes comment commands to a linked author, host, enabled bot and repository', async () => {
  const { db, a, others, hello, send, app, manage, create } = await linked()
  try {
    hello([{ event: 'comment' }])
    const url = new URL(`${root}/default-bot`, 'https://localhost')
    const put = (botId: string | null, userId = '7', owner = a) =>
      app.manage(owner, 'PUT', url, { v: 1, botId, userId })[0]
    expect(put('bot', '8')).toBe(409)
    for (const owner of others) {
      expect(put('bot', '7', owner)).toBe(409)
    }
    expect(put('missing')).toBe(409)
    expect(put('bot')).toBe(204)
    expect(
      create(db).manage(a, 'GET', new URL(`${root}/state`, 'https://localhost'), null)[1]
    ).toMatchObject({ commentCommand: '/test-app', defaultBotId: 'bot' })
    const sender = { ...account, type: 'User' }
    const ask = (body: string, id: number) => ({
      action: 'created',
      installation: { id: 10 },
      repository,
      issue: { number: 3 },
      sender,
      comment: {
        user: sender,
        id,
        body,
        created_at: new Date().toISOString(),
        html_url: 'https://github.com/wtj-0527/apimes-studio/issues/3'
      }
    })
    const request = ask('/test-app: review this', 700)
    expect((await send('bad', request, 'issue_comment', 'incorrect'))[0]).toBe(401)
    await send('other-repo', { ...request, repository: { ...repository, id: 21 } }, 'issue_comment')
    await send(
      'wrong-actor',
      { ...request, comment: { ...request.comment, user: { ...sender, id: 8 } } },
      'issue_comment'
    )
    await send('unknown', ask('/test-app unknown check', 701), 'issue_comment')
    await send('plain', ask('review this', 702), 'issue_comment')
    const poll = () => db.poll(a, 1, Date.now())?.deliveries
    expect(poll()).toEqual([])
    const ruleUrl = new URL(`${root}/repository-rule`, 'https://localhost')
    const rule = { botId: 'bot', userIds: ['8'] }
    const save = (changes: object = {}, owner = a) =>
      app.manage(owner, 'PUT', ruleUrl, {
        v: 1,
        userId: '7',
        installationId: '10',
        repoId: '20',
        rule,
        ...changes
      })[0]
    for (const owner of others) {
      expect(save({}, owner)).toBe(409)
    }
    expect(save({ userId: '8' })).toBe(409)
    expect(save({ repoId: '21' })).toBe(409)
    expect(save({ installationId: '11' })).toBe(409)
    expect(save({ rule: { ...rule, userIds: ['alice'] } })).toBe(400)
    expect(save({ rule: { ...rule, botId: 'missing' } })).toBe(409)
    const external = async (id: number, body = '/test-app: review', actor = 8) => {
      const user = { ...sender, id: actor }
      const payload = ask(body, id)
      await send(
        `external-${id}`,
        { ...payload, sender: user, comment: { ...payload.comment, user } },
        'issue_comment'
      )
    }
    await external(800)
    expect(poll()).toMatchObject([{ kind: 'trigger' }])
    expect(save()).toBe(204)
    expect(put(null)).toBe(204)
    expect(
      create(db).manage(a, 'GET', new URL(`${root}/state`, 'https://localhost'), null)[1]
    ).toMatchObject({
      installations: [{ repositories: [{ repoId: '20', rule: { botId: 'bot', userIds: ['8'] } }] }]
    })
    db.db.exec(
      `CREATE TEMP TRIGGER fail_rule BEFORE INSERT ON gh_rules BEGIN SELECT RAISE(ABORT,'write failed'); END`
    )
    expect(() => save({ rule: { botId: 'second', userIds: [] } })).toThrow('write failed')
    db.db.exec('DROP TRIGGER fail_rule')
    await external(801, '/test-app reviewer review', 9)
    await external(802, '/test-app other review')
    expect(poll()).toEqual([])
    await external(811, '/test-app:   ')
    await external(812, '/test-app not-a-request')
    expect(poll()).toMatchObject([{ kind: 'trigger' }, { kind: 'trigger' }])
    await external(808, 'ordinary comment')
    expect(poll()).toMatchObject([{ kind: 'trigger' }])
    await send('named-owner', ask('/test-app other review', 809), 'issue_comment')
    expect(poll()).toEqual([])
    await external(803)
    expect(poll()).toMatchObject([
      {
        asker: { role: 'member', userId: '8', place: { id: 'wtj-0527/apimes-studio#3' } },
        conversation: { externalId: 'github:10:20:3:member:8' }
      }
    ])
    await external(810)
    expect(save({ rule: { ...rule, userIds: [] } })).toBe(204)
    expect(db.poll(a, 1, Date.now() + 31000)?.deliveries.filter((d) => d.kind === 'start')).toEqual(
      []
    )
    await external(804, '/test-app reviewer review')
    expect(poll()).toEqual([])
    expect(save({ rule: null })).toBe(204)
    await external(805)
    expect(poll()).toMatchObject([{ kind: 'trigger' }])
    expect(put('bot')).toBe(204)
    await send('valid', request, 'issue_comment')
    await send('again', request, 'issue_comment')
    expect(poll()).toMatchObject([
      {
        kind: 'start',
        prompt: 'review this',
        placeId: 'WyJib3QiLCJib3QiXQ',
        asker: { role: 'owner', userId: '7' }
      }
    ])
    await send('explicit', ask('/test-app reviewer named', 704), 'issue_comment')
    expect(poll()).toMatchObject([{ kind: 'start', prompt: 'named' }])
    expect(put(null)).toBe(204)
    expect(manage(a, '/state')[1]).toMatchObject({ defaultBotId: null })
    await send('cleared', ask('/test-app: check', 703), 'issue_comment')
    await send('upstream', ask('@orca-bots reviewer check', 705), 'issue_comment')
    await send(
      'expired',
      { ...request, comment: { ...request.comment, id: 706, created_at: '2020-01-01T00:00:00Z' } },
      'issue_comment'
    )
    expect(poll()).toEqual([])
    expect(put('bot')).toBe(204)
    await send(
      'removed',
      { action: 'removed', installation: { id: 10 }, repositories_removed: [repository] },
      'installation_repositories'
    )
    expect(put('bot')).toBe(409)
    expect(manage(a, '/state')[1]).toMatchObject({ defaultBotId: null })
    await send('denied', ask('/test-app: check', 707), 'issue_comment')
    expect(poll()).toEqual([])
  } finally {
    db.close()
  }
})

it('asks by @mention and bot name, picks the only bot, and says how to name one when several may', async () => {
  const { db, a, send, manage, answers } = await linked(undefined, undefined, 'apimes-bot')
  try {
    const bot = (id: string, name: string, handle: string, repos?: string[]) => ({
      id,
      name,
      handle,
      agent: 'test',
      members: [],
      paused: false,
      sharedAppWorkspaces: [
        { source: 'github', workspaceId: '10', members: [], ...(repos ? { repos } : {}) }
      ]
    })
    let helloRev = 1
    const hello = (bots: object[], triggers: object[] = []) => {
      helloRev = db.hello(
        a,
        ConnectorHelloRequestSchema.parse({
          v: 1,
          contract: 1,
          hostName: 'test',
          runtime: 'desktop',
          platform: 'mac',
          orcaVersion: 'test',
          features: ['trigger'],
          sources: ['github'],
          promptKinds: [],
          bots,
          triggers
        })
      )
    }
    expect(manage(a, '/state')[1]).toMatchObject({ mentionCommand: '@apimes-bot', repoScopes: true })
    const sender = { ...account, type: 'User' }
    let next = 900
    const ask = async (body: string, review = false) => {
      const id = next++
      const comment = {
        user: sender,
        id,
        body,
        created_at: new Date().toISOString(),
        html_url: `https://github.com/wtj-0527/apimes-studio/issues/3#${id}`
      }
      const common = { action: 'created', installation: { id: 10 }, repository, sender, comment }
      await send(
        `ask-${id}`,
        review ? { ...common, pull_request: { number: 3 } } : { ...common, issue: { number: 3 } },
        review ? 'pull_request_review_comment' : 'issue_comment'
      )
      return (db.poll(a, helloRev, Date.now())?.deliveries ?? []).flatMap((d) =>
        d.kind === 'start' ? [[d.placeId, d.prompt, d.asker.place.kind]] : []
      )
    }
    const dev = Buffer.from(JSON.stringify(['bot', 'dev'])).toString('base64url')
    const rev = Buffer.from(JSON.stringify(['bot', 'rev'])).toString('base64url')
    // One bot: no name needed, on a comment or a line note.
    hello([bot('dev', '开发', 'bot-7')])
    expect(await ask('@apimes-bot 帮我看看')).toEqual([[dev, '帮我看看', 'issue']])
    expect(await ask('先说背景\n@APIMES-BOT，看下迁移', true)).toEqual([
      [dev, '先说背景\n看下迁移', 'pull_request']
    ])
    // Quoted, in a code block, written by Orca or this app, or another name: never a request.
    expect(await ask('> @apimes-bot 帮我看看')).toEqual([])
    expect(await ask('```\n@apimes-bot 帮我看看\n```')).toEqual([])
    expect(await ask('@apimes-bot 帮我看看\n<!-- apimes:p1 -->')).toEqual([])
    expect(await ask('@apimes-bots 帮我看看')).toEqual([])
    expect(await ask('cc @apimes-bot 帮我看看')).toEqual([])
    expect(answers).toEqual([])
    // Two bots: a name (or the old handle) picks one; no name is answered once with how to name one.
    hello([bot('dev', '开发', 'bot-7'), bot('rev', '代码评审', 'reviewer')])
    expect(await ask('@apimes-bot 代码评审 再过一遍')).toEqual([[rev, '再过一遍', 'issue']])
    expect(await ask('@apimes-bot bot-7 check')).toEqual([[dev, 'check', 'issue']])
    expect(await ask('@apimes-bot 帮我看看')).toEqual([])
    expect(answers).toHaveLength(1)
    expect(answers[0]).toContain('开发、代码评审')
    expect(answers[0]).toContain('`@apimes-bot 开发 …`')
    expect(answers[0]).toContain('<!-- apimes:ask -->')
    // A bot kept to other repositories is not asked here, nor woken by its events.
    hello(
      [bot('dev', '开发', 'bot-7', ['21']), bot('rev', '代码评审', 'reviewer')],
      [
        {
          id: 'c',
          event: 'comment',
          source: 'github',
          automationId: 'c',
          botId: 'dev',
          graceMinutes: 10
        }
      ]
    )
    expect(await ask('@apimes-bot 帮我看看')).toEqual([[rev, '帮我看看', 'issue']])
    expect(answers).toHaveLength(1)
    const stranger = { login: 'someone', id: 99, type: 'User' }
    await send(
      'other-comment',
      {
        action: 'created',
        installation: { id: 10 },
        repository,
        sender: stranger,
        issue: { number: 3 },
        comment: {
          id: 990,
          body: 'hi',
          created_at: new Date().toISOString(),
          html_url: 'https://github.com/x'
        }
      },
      'issue_comment'
    )
    expect(db.poll(a, helloRev, Date.now())?.deliveries).toEqual([])
    hello(
      [bot('dev', '开发', 'bot-7', ['20'])],
      [
        {
          id: 'c',
          event: 'comment',
          source: 'github',
          automationId: 'c',
          botId: 'dev',
          graceMinutes: 10
        }
      ]
    )
    await send(
      'other-comment-2',
      {
        action: 'created',
        installation: { id: 10 },
        repository,
        sender: stranger,
        issue: { number: 3 },
        comment: {
          id: 991,
          body: 'hi',
          created_at: new Date().toISOString(),
          html_url: 'https://github.com/x'
        }
      },
      'issue_comment'
    )
    expect(db.poll(a, helloRev, Date.now())?.deliveries).toMatchObject([{ kind: 'trigger' }])
  } finally {
    db.close()
  }
})
