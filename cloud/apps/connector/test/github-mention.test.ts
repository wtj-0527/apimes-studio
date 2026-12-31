import { expect, it } from 'vitest'
import { ConnectorHelloRequestSchema } from '@apimes-cloud/connector-contract'
import { account, linked, repository } from './github-linked.js'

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

it('wakes nothing on a renamed repository, nor for the one that took its name, until GitHub is connected again', async () => {
  const { db, a, app, send, manage, hello, repositories } = await linked(undefined, undefined, 'apimes-bot')
  try {
    const old = repository.full_name
    const event = 'pr_merged'
    hello([
      { event, automationId: 'anywhere', id: 'anywhere', in: undefined },
      { event, automationId: 'by-id', id: 'by-id' },
      { event, automationId: 'by-name', id: 'by-name', in: [old] }
    ])
    // 20 was renamed with no event, and 21 took its name: this computer keeps both under it.
    const renamed = { ...repository, full_name: 'wtj-0527/renamed' }
    const taker = { id: 21, full_name: old }
    const installation = { id: 10 }
    await send('added', { action: 'added', installation, repositories_added: [taker] }, 'installation_repositories')
    expect(db.db.prepare('SELECT repo,name FROM gh_repos WHERE machine=? ORDER BY repo').all('host')).toEqual([
      { repo: '20', name: old },
      { repo: '21', name: old }
    ])
    let next = 1
    const woken = async (where: typeof repository) => {
      const n = next++
      const at = new Date().toISOString()
      await send(
        `merged-${n}`,
        {
          action: 'closed',
          installation,
          repository: where,
          sender: { login: 'someone', id: 99, type: 'User' },
          number: n,
          pull_request: { merged: true, title: 'Ship', closed_at: at }
        },
        'pull_request'
      )
      const sender = { ...account, type: 'User' }
      const comment = { user: sender, id: n, body: '@apimes-bot reviewer check', created_at: at, html_url: 'https://github.com/x' }
      await send(
        `ask-${n}`,
        { action: 'created', installation, repository: where, sender, issue: { number: n }, comment },
        'issue_comment'
      )
      return (db.poll(a, 1, Date.now())?.deliveries ?? [])
        .map((d) => (d.kind === 'trigger' ? d.automationId : d.kind))
        .sort()
    }
    expect(await woken(renamed)).toEqual([])
    expect(await woken(taker)).toEqual(['anywhere', 'by-name', 'start'])

    repositories.splice(0, 1, renamed, taker)
    const { authorizeUrl } = manage(a, '/connect', { v: 1 })[1] as { authorizeUrl: string }
    const query = new URL(authorizeUrl).searchParams
    query.set('code', 'abc')
    const result = new URL(String(await app.callback(query))).searchParams.get('t')
    expect(manage(a, '/connect/redeem', { v: 1, result })[0]).toBe(200)
    expect(await woken(renamed)).toEqual(['anywhere', 'by-id', 'start'])
    expect(await woken(taker)).toEqual(['anywhere', 'by-name', 'start'])
  } finally {
    db.close()
  }
})
