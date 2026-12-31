// A host linked to installation 10 through the real connect flow, its bots sharing it, for the tests of
// what a bot may find, read and write there.
import { generateKeyPairSync } from 'node:crypto'
import { expect } from 'vitest'
import { ConnectorHelloRequestSchema } from '@apimes-cloud/connector-contract'
import { Outbox, type Owner } from '../src/outbox.js'
import { GitHubConnector } from '../src/github-actions.js'
import { root } from '../src/github-auth.js'
import { fakeGitHub, type FakeRepo } from './github-fake.js'

export type { FakeRepo }
const pem = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString()
const secret = 'local test key'.repeat(4)

export async function linkedActions(
  repos: FakeRepo[],
  { actions, triggers = [] }: {
    actions?: { writeRepos: string[]; writeBots: string[] } | null
    triggers?: object[]
  } = {}
) {
  const github = fakeGitHub(repos)
  const db = new Outbox(':memory:')
  const app = new GitHubConnector(
    db,
    {
      appId: '123',
      slug: 'test-app',
      clientId: 'client',
      clientSecret: 'secret',
      secret,
      pem,
      origin: 'https://connector.apimes.com',
      ...(actions === null ? {} : { actions: actions ?? { writeRepos: ['30'], writeBots: ['writer'] } }),
      request: github.request
    },
    () => {}
  )
  const owner: Owner = ['7', 'host']
  const manage = (path: string, data?: object) =>
    db.transaction(() => app.manage(owner, data ? 'POST' : 'GET', new URL(root + path, 'https://localhost'), data))
  const start = manage('/connect', { v: 1 })[1] as { authorizeUrl: string }
  const query = new URL(start.authorizeUrl).searchParams
  query.set('installation_id', '10')
  query.set('code', 'abc')
  const callback = await app.callback(query)
  expect(manage('/connect/redeem', { v: 1, result: new URL(String(callback)).searchParams.get('t') })[0]).toBe(200)
  const bot = (id: string, repos?: string[]) => ({
    id,
    agent: 'test',
    name: id,
    members: [],
    paused: false,
    sharedAppWorkspaces: [
      { source: 'github', workspaceId: '10', members: [], ...(repos ? { repos } : {}) }
    ]
  })
  db.hello(
    owner,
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
      bots: [bot('writer'), bot('other'), bot('scoped', ['30']), { ...bot('unshared'), sharedAppWorkspaces: [] }],
      triggers
    })
  )
  const act = async (request: object, as: Owner = owner) => (await app.act(as, { v: 1, ...request }))[1]
  return { db, app, owner, github, secret, act }
}
