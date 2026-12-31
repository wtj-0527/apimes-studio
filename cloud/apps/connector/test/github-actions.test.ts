import { generateKeyPairSync } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { ConnectorHelloRequestSchema } from '@apimes-cloud/connector-contract'
import { Outbox, type Owner } from '../src/outbox.js'
import { GitHubConnector } from '../src/github-actions.js'
import { root } from '../src/github-auth.js'
import { fakeGitHub, type FakeRepo } from './github-fake.js'

const pem = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString()
const issue = (number: number, pull?: true) => ({
  number,
  title: `Issue ${number}`,
  body: 'It breaks',
  state: 'open',
  state_reason: null,
  user: { login: 'stranger' },
  labels: [],
  comments: [],
  ...(pull ? { pull } : {})
})

/** A host linked to installation 10 (both repositories) through the real connect flow, its bot
 *  sharing the installation; only the feedback repository and `writer` may write. */
async function linked(
  actions: { writeRepos: string[]; writeBots: string[] } | null = {
    writeRepos: ['30'],
    writeBots: ['writer']
  }
) {
  const feedback: FakeRepo = {
    id: 30,
    full_name: 'wtj-0527/apimes-studio-feedback',
    labels: ['type:bug', 'spam'],
    issues: [issue(17), issue(18, true)]
  }
  const studio: FakeRepo = { id: 20, full_name: 'wtj-0527/apimes-studio', labels: ['spam'], issues: [issue(5)] }
  const github = fakeGitHub([feedback, studio])
  const db = new Outbox(':memory:')
  const app = new GitHubConnector(
    db,
    {
      appId: '123',
      slug: 'test-app',
      clientId: 'client',
      clientSecret: 'secret',
      secret: 'local test key'.repeat(4),
      pem,
      origin: 'https://connector.apimes.com',
      ...(actions ? { actions } : {}),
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
      bots: [bot('writer'), bot('other'), bot('scoped', ['30'])]
    })
  )
  const act = async (request: object, as: Owner = owner) => (await app.act(as, { v: 1, ...request }))[1]
  return { db, app, github, feedback, studio, act }
}

const comment = (args: object = {}) => ({
  botId: 'writer',
  verb: 'post',
  ref: 'wtj-0527/apimes-studio-feedback#17',
  args: { text: 'Thanks, fixed in 1.2', postId: 'p1', ...args },
  turnFor: 'owner'
})

it('writes only the allowed repository, for the allowed bot, on an owner-approved issue, with a narrowed token', async () => {
  const { db, github, act } = await linked()
  try {
    const refusals = [
      [{ ...comment(), botId: 'other' }, 'bot_not_allowed'],
      [{ ...comment(), turnFor: 'someone_else' }, 'owner_approval_required'],
      [{ ...comment(), turnFor: undefined }, 'owner_approval_required'],
      [{ ...comment(), ref: 'wtj-0527/apimes-studio#5' }, 'repo_not_allowed'],
      [{ ...comment(), ref: 'github:10:20:5' }, 'repo_not_allowed'],
      [{ ...comment(), ref: 'someone/else#1' }, 'not_found'],
      [{ ...comment(), ref: 'slack:T1:C1' }, 'unsupported'],
      [{ ...comment(), botId: 'unknown' }, 'unknown_bot'],
      [{ ...comment(), verb: 'reply' }, 'unsupported'],
      [{ ...comment(), verb: 'edit' }, 'unsupported'],
      [{ ...comment(), ref: 'wtj-0527/apimes-studio-feedback#18' }, 'not_an_issue'],
      [{ ...comment({ fields: { addLabels: ['made-up'] } }) }, 'unknown_label'],
      [{ ...comment({ fields: { assignee: 'x' } }) }, 'invalid_request']
    ] as const
    for (const [request, refusal] of refusals) {
      expect(await act(request)).toMatchObject({ ok: false, refusal })
    }
    expect(github.writes()).toEqual([])
    expect(await act({ ...comment(), botId: 'writer' }, ['8', 'host'])).toMatchObject({ ok: false, refusal: 'unknown_bot' })

    expect(
      await act(comment({ fields: { addLabels: ['Type:Bug'], state: 'not_planned' } }))
    ).toMatchObject({ ok: true, result: { url: expect.stringContaining('apimes-studio-feedback/issues/17') } })
    const writes = github.writes()
    expect(writes.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /repos/wtj-0527/apimes-studio-feedback/issues/17/comments',
      'POST /repos/wtj-0527/apimes-studio-feedback/issues/17/labels',
      'PATCH /repos/wtj-0527/apimes-studio-feedback/issues/17'
    ])
    expect(writes[0]?.body).toEqual({ body: 'Thanks, fixed in 1.2\n\n<!-- apimes:p1 -->' })
    expect(writes[1]?.body).toEqual({ labels: ['type:bug'] })
    const minted = github.calls.filter((c) => c.path === '/app/installations/10/access_tokens' && c.body)
    expect(minted.map((c) => c.body)).toEqual([
      { repository_ids: [30], permissions: { issues: 'write', metadata: 'read' } }
    ])
    const log = db.db.prepare('SELECT outcome,repo,text_sha256,text_len FROM gh_action_log').all()
    expect(log).toHaveLength(refusals.length + 2)
    expect(log.at(-1)).toMatchObject({ outcome: 'ok', repo: '30', text_len: 20 })
    expect(JSON.stringify(log)).not.toContain('Thanks')
  } finally {
    db.close()
  }
})

it('posts once per postId, finding an earlier try whose answer was lost', async () => {
  const { db, github, feedback, act } = await linked()
  try {
    const posts = () => github.writes().filter((c) => c.method === 'POST').length
    github.failNextPost(502)
    expect(await act(comment())).toMatchObject({ ok: false, refusal: 'post_uncertain' })
    const retried = await act(comment())
    expect(retried).toMatchObject({ ok: true })
    expect(await act(comment())).toEqual(retried)
    expect(posts()).toBe(1)
    expect(feedback.issues[0]?.comments).toHaveLength(1)
    expect(await act(comment({ text: 'Something else' }))).toMatchObject({ ok: false, refusal: 'postid_reused' })
    expect(posts()).toBe(1)
  } finally {
    db.close()
  }
})

it('adds a repository the installation gains to hosts already linked to it', async () => {
  const { db, app, act } = await linked()
  try {
    db.db.prepare("DELETE FROM gh_repos WHERE repo='30'").run()
    expect(await act({ botId: 'writer', verb: 'read', ref: 'wtj-0527/apimes-studio-feedback#17' })).toMatchObject({
      refusal: 'not_found'
    })
    const { createHmac } = await import('node:crypto')
    const raw = Buffer.from(
      JSON.stringify({
        action: 'added',
        installation: { id: 10 },
        repositories_added: [{ id: 30, full_name: 'wtj-0527/apimes-studio-feedback' }]
      })
    )
    await app.receive(raw, {
      'x-github-event': 'installation_repositories',
      'x-github-delivery': 'added',
      'x-hub-signature-256': `sha256=${createHmac('sha256', 'local test key'.repeat(4)).update(raw).digest('hex')}`
    })
    expect(await act({ botId: 'writer', verb: 'read', ref: 'wtj-0527/apimes-studio-feedback#17' })).toMatchObject({
      ok: true,
      result: { facts: { state: { type: 'open' } }, messages: [{ author: 'stranger' }] }
    })
  } finally {
    db.close()
  }
})

const find = (ref: string, more: object = {}) => ({
  botId: 'writer',
  verb: 'find',
  ref,
  args: { of: 'place' },
  ...more
})

it('finds only repositories this host connected and this bot may use, with writes off, asking GitHub nothing', async () => {
  const { db, app, github, act } = await linked(null)
  try {
    const asked = github.calls.length
    const studio = {
      ok: true,
      result: { matches: [{ ref: 'github:10:20', label: 'wtj-0527/apimes-studio', exact: true }] }
    }
    for (const ref of [
      'WTJ-0527/apimes-studio',
      'https://github.com/wtj-0527/apimes-studio.git',
      'https://github.com/wtj-0527/apimes-studio/actions/runs/5',
      'github:10:20',
      'github:9:20'
    ]) {
      expect(await act(find(ref))).toEqual(studio)
    }
    // Another account's repository reads exactly as one that doesn't exist, by name and by id.
    db.db.prepare("INSERT INTO gh_repos VALUES('77','99','rival/secret','rival','8','host')").run()
    for (const ref of ['rival/secret', 'rival/nothing', 'github:77:99', 'github:77:98']) {
      expect(await act(find(ref))).toEqual({ ok: true, result: { matches: [] } })
    }
    expect(await act(find('wtj-0527/apimes-studio', { botId: 'scoped' }))).toMatchObject({
      ok: false,
      refusal: 'not_shared'
    })
    expect(await act(find('wtj-0527/apimes-studio'), ['7', 'other'])).toMatchObject({
      refusal: 'unknown_bot'
    })
    // Refused rather than no match, so a desktop keeps saving these by name.
    for (const request of [
      find('wtj-0527/apimes-studio#5', { args: { of: 'subject' } }),
      find('C0123ABCD'),
      find('ENG'),
      find('slack:T1:C1')
    ]) {
      expect(await act(request)).toMatchObject({ ok: false, refusal: 'unsupported' })
    }
    for (const verb of ['read', 'post', 'set']) {
      expect(await act({ ...comment(), verb })).toMatchObject({ ok: false, refusal: 'unsupported' })
    }
    expect(github.calls).toHaveLength(asked)

    // Revoked: the same words whatever is asked for.
    db.db.prepare("DELETE FROM gh_repos WHERE account='7'").run()
    const gone = await act(find('wtj-0527/apimes-studio'))
    expect(gone).toMatchObject({ ok: false, refusal: 'disconnected' })
    expect(await act(find('rival/secret'))).toEqual(gone)
    expect(app.actionsEnabled).toBe(false)
  } finally {
    db.close()
  }
})

it('looks up at most 60 repositories a minute for one computer', async () => {
  const { db, act } = await linked(null)
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-01T00:00:01Z') })
  try {
    for (let n = 0; n < 60; n++) {
      expect(await act(find('a/b'))).toMatchObject({ ok: true })
    }
    expect(await act(find('a/b'))).toMatchObject({ ok: false, refusal: 'rate_limited' })
    vi.setSystemTime(Date.parse('2026-12-01T00:01:01Z'))
    expect(await act(find('a/b'))).toMatchObject({ ok: true })
  } finally {
    vi.useRealTimers()
    db.close()
  }
})
