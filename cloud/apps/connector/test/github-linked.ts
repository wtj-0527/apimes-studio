// A host linked to installation 10 through the real connect flow, shared by the GitHub tests.
import { createHmac, generateKeyPairSync } from 'node:crypto'
import { expect } from 'vitest'
import { ConnectorHelloRequestSchema } from '@apimes-cloud/connector-contract'
import { Outbox, type Owner } from '../src/outbox.js'
import { GitHubApp } from '../src/github.js'
import { root } from '../src/github-auth.js'

export const repository = { id: 20, full_name: 'wtj-0527/apimes-studio' }
export const account = { login: 'wtj-0527', id: 7 }
const secret = 'local test key'.repeat(4)
const pem = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString()
export type Suite = {
  id: number
  status: string
  conclusion: string | null
  latest_check_runs_count?: number
  app?: { name: string }
}

/** A host linked to installation 10 through the real connect flow, with GitHub's API answered by
 *  `checkSuites` for the commit's suites. */
export async function linked(
  checkSuites: () => Suite[] = () => [],
  file = ':memory:',
  mention?: string,
  api: (path: string) => object | undefined = () => undefined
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
        github4: true,
        request: async (url, init) => {
          const path = new URL(String(url)).pathname
          calls.push(`${init?.method ?? 'GET'} ${path}`)
          if (init?.method === 'POST' && path.endsWith('/comments')) {
            answers.push(JSON.parse(String(init.body)).body)
            return Response.json({ id: 1 }, { status: 201 })
          }
          const answer = api(path)
          if (answer) {
            return Response.json(answer)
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
  const hello = (events: ({ event: string } & Record<string, unknown>)[], owners = [a, ...others]) => {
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
      triggers: events.map(({ event, ...filters }) => ({
        id: event,
        event,
        source: 'github',
        automationId: event,
        botId: 'bot',
        graceMinutes: 10,
        in: ['github:10:20'],
        ...filters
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
