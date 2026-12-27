import { expect, it } from 'vitest'
import { account, linked, repository } from './github-linked.js'

const at = '2026-12-01T01:00:00Z'
const stranger = { login: 'someone', id: 99, type: 'User' }
const owner = { ...account, type: 'User' }
const sha = (c: string) => c.repeat(40)
const inRepo = { installation: { id: 10 }, repository, sender: stranger }
const pull = (action: string, more: object = {}, head = sha('a')) => ({
  ...inRepo,
  action,
  number: 9,
  pull_request: {
    number: 9,
    title: 'Fix it',
    updated_at: at,
    created_at: at,
    base: { ref: 'main' },
    head: { ref: 'fix', sha: head, repo: { id: 20 } }
  },
  ...more
})

it("never starts a bot on its owner's own changes, but their new pull request where a rule asks", async () => {
  const { hello, send, queued, polled } = await linked()
  hello([
    { event: 'pr_opened', fromOwner: true, from: ['99'] },
    { event: 'pr_ready' },
    { event: 'labeled', label: 'BUG' },
    { event: 'review_requested' },
    { event: 'assigned' },
    { event: 'mentioned' },
    { event: 'issue_closed', exceptFrom: ['99'] }
  ])
  await send('1', pull('opened', { sender: owner }), 'pull_request')
  expect(polled()).toMatchObject([
    { event: { fromOwner: true, pr: { repoId: '20', number: 9, headRef: 'fix' } } }
  ])
  await send('2', pull('opened', { sender: { ...stranger, id: 98 } }), 'pull_request')
  await send('3', pull('ready_for_review', { sender: owner }), 'pull_request')
  await send('4', pull('ready_for_review', { sender: { ...stranger, type: 'Bot' } }), 'pull_request')
  await send('5', pull('labeled', { label: { name: 'docs' } }), 'pull_request')
  await send('6', pull('review_requested', { requested_reviewer: { id: 98 } }), 'pull_request')
  await send('7', pull('assigned', { assignee: { id: 98 } }), 'pull_request')
  const issue = { number: 3, title: 'T', updated_at: at, closed_at: at }
  await send('8', { ...inRepo, action: 'closed', issue }, 'issues')
  const comment = (id: number, body: string) => ({
    ...inRepo,
    action: 'created',
    issue: { number: 3 },
    comment: { id, body, created_at: at, html_url: 'https://github.com/x' }
  })
  await send('9', comment(1, 'see `@wtj-0527` and @wtj-0527x'), 'issue_comment')
  expect(queued()).toEqual([])
  await send('10', pull('labeled', { label: { name: 'bug' } }), 'pull_request')
  await send('11', pull('review_requested', { requested_reviewer: { id: 7 } }), 'pull_request')
  await send('12', pull('assigned', { assignee: { id: 7 } }), 'pull_request')
  await send('13', comment(2, 'cc @WTJ-0527, look'), 'issue_comment')
  expect(queued()).toEqual(['labeled', 'review_requested', 'assigned', 'mentioned'])
})

it('turns several pushes into one delivery, the last, once they stop', async () => {
  const { db, a, hello, send } = await linked()
  hello([{ event: 'pr_pushed' }])
  await send('1', pull('synchronize', {}, sha('b')), 'pull_request')
  await send('2', pull('synchronize', {}, sha('c')), 'pull_request')
  expect(db.poll(a, 1, Date.now())?.deliveries).toEqual([])
  expect(db.poll(a, 1, Date.now() + 31000)?.deliveries).toMatchObject([
    { event: { key: `20:9:pr_pushed:${sha('c')}` } }
  ])
})

it('tells only people GitHub shows an alert to, and only its title, severity and link', async () => {
  let permission = 'read'
  const { hello, send, polled } = await linked(undefined, undefined, undefined, (path) =>
    path.endsWith('/permission') ? { permission, user: { id: 7 } } : undefined
  )
  hello([{ event: 'security_alert' }])
  const alert = (number: number) => ({
    ...inRepo,
    action: 'created',
    alert: {
      number,
      created_at: at,
      html_url: `https://github.com/x/${number}`,
      secret_type_display_name: 'AWS key',
      secret: 'AKIA-LEAK'
    }
  })
  await send('1', alert(1), 'secret_scanning_alert')
  permission = 'write'
  await send('2', alert(2), 'secret_scanning_alert')
  expect(polled()).toEqual([])
  permission = 'admin'
  await send('3', alert(3), 'secret_scanning_alert')
  const got = polled()
  expect(got).toMatchObject([{ event: { text: 'high: AWS key', url: 'https://github.com/x/3' } }])
  expect(JSON.stringify(got)).not.toContain('LEAK')
})

it('waits on one workflow run, whose title cannot pass for its result', async () => {
  const { hello, send, polled } = await linked()
  hello([{ event: 'workflow_finished', run: '55', textContains: '[conclusion=failure]' }])
  const run = (id: number, conclusion: string) => ({
    ...inRepo,
    action: 'completed',
    workflow_run: {
      id,
      run_attempt: 1,
      name: 'CI [conclusion=failure]',
      conclusion,
      html_url: 'https://github.com/x',
      updated_at: at
    }
  })
  await send('1', run(54, 'failure'), 'workflow_run')
  await send('2', run(55, 'success'), 'workflow_run')
  expect(polled()).toEqual([])
  await send('3', run(55, 'failure'), 'workflow_run')
  expect(polled()).toHaveLength(1)
})

it('notices a conflict once, after GitHub has worked it out, and again only after it was solved', async () => {
  let mergeable: boolean | null = null
  const { app, hello, send, queued } = await linked(undefined, undefined, undefined, (path) =>
    path.endsWith('/pulls/9')
      ? {
          state: 'open',
          title: 'Fix it',
          mergeable,
          user: owner,
          head: { sha: sha('a') },
          base: { ref: 'main', sha: sha(mergeable === false ? 'd' : 'e') }
        }
      : undefined
  )
  hello([{ event: 'pr_conflicted', subject: 'github:10:20:9' }])
  let now = Date.now()
  const check = async () => {
    now += 60000
    await app.checkAgain(now)
    return queued()
  }
  await send('1', pull('synchronize'), 'pull_request')
  expect(await check()).toEqual([])
  mergeable = false
  expect(await check()).toEqual(['pr_conflicted'])
  await send('2', pull('synchronize'), 'pull_request')
  expect(await check()).toEqual([])
})

it('says which events the app can send and which an installation has not allowed', async () => {
  const { app, a, manage } = await linked(undefined, undefined, undefined, (path) =>
    path === '/app'
      ? {
          permissions: { actions: 'read', vulnerability_alerts: 'read' },
          events: ['workflow_run', 'dependabot_alert']
        }
      : path === '/app/installations/10'
        ? { id: 10, app_id: 123, suspended_at: null, account, permissions: { actions: 'read' } }
        : undefined
  )
  await app.refreshPermissions(a)
  expect(app.features).toContain('triggers.workflows')
  expect(app.features).toContain('triggers.security_alerts')
  expect(app.features).not.toContain('triggers.deployments')
  expect(manage(a, '/state')[1]).toMatchObject({
    installations: [{ missingEvents: ['security_alert'] }]
  })
})

it("asks again who may see an alert when GitHub didn't say, then tells them once", async () => {
  let up = false
  const { app, hello, send, queued } = await linked(undefined, undefined, undefined, (path) =>
    path.endsWith('/permission')
      ? up
        ? { permission: 'admin', user: { id: 7 } }
        : { message: 'broken' }
      : undefined
  )
  hello([{ event: 'security_alert' }])
  const alert = { number: 1, created_at: at, html_url: 'https://github.com/x/1' }
  await send('1', { ...inRepo, action: 'created', alert }, 'secret_scanning_alert')
  expect(queued()).toEqual([])
  up = true
  await app.checkAgain(Date.now() + 61000)
  expect(queued()).toEqual(['security_alert'])
  await app.checkAgain(Date.now() + 86400000)
  expect(queued()).toEqual([])
})

it("starts on each of the owner's pull requests in a busy repository, but not on a marked one", async () => {
  const { hello, send, queued, polled } = await linked()
  hello([{ event: 'pr_opened', fromOwner: true }, { event: 'issue_closed' }])
  const opened = (number: number, body = '') => {
    const p = pull('opened', { sender: owner })
    const head = { ...p.pull_request.head, ref: `fix-${number}`, repo: { id: 21 } }
    return { ...p, number, pull_request: { ...p.pull_request, number, body, head } }
  }
  await send('0', opened(100, 'Done <!-- apimes:run -->'), 'pull_request')
  expect(queued()).toEqual([])
  for (let n = 1; n <= 5; n++) {
    const issue = { number: 50 + n, title: 'T', updated_at: at, closed_at: at }
    await send(`i${n}`, { ...inRepo, action: 'closed', issue }, 'issues')
    expect(queued()).toEqual(['issue_closed'])
    await send(`p${n}`, opened(n), 'pull_request')
    expect(polled()).toMatchObject([
      { event: { pr: { repoId: '20', headRepoId: '21', headRef: `fix-${n}`, number: n } } }
    ])
  }
})

it('starts a bot on mentions at most 30 times an hour, counting only those of its owner', async () => {
  const { db, hello, send } = await linked()
  hello([{ event: 'mentioned' }])
  for (let id = 1; id <= 70; id++) {
    const body = id % 2 ? '@wtj-0527 look' : 'no one'
    const comment = { id, body, created_at: at, html_url: 'https://github.com/x' }
    await send(`${id}`, { ...inRepo, action: 'created', issue: { number: 3 }, comment }, 'issue_comment')
  }
  expect(db.db.prepare('SELECT count(*) n FROM deliveries').get()?.n).toBe(30)
})
