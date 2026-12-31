// A repository is its installation and id; its name is only what GitHub last said it is called.
import { createHmac } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { linkedActions, type FakeRepo } from './github-actions-host.js'

const NEW = 'acme/new'
const OLD = 'acme/old'
const issue = {
  number: 5, title: '', body: '', state: 'open', state_reason: null, user: { login: 'x' }, labels: [], comments: []
}
const repo = (id: number, full_name: string): FakeRepo => ({
  id, full_name, labels: [], issues: [{ ...issue, title: `in ${id}` }]
})
const none = { ok: true, result: { matches: [] } }
const only = (id: number, name: string) => ({
  ok: true,
  result: { matches: [{ ref: `github:10:${id}`, label: name, exact: true }] }
})
const rule = (id: string, where: string, botId = 'writer') => ({
  id, automationId: id, botId, source: 'github', event: 'pr_merged', graceMinutes: 10, in: [where]
})
const cleanups: (() => void)[] = []
afterEach(() => {
  vi.useRealTimers()
  cleanups.splice(0).forEach((cleanup) => cleanup())
})

async function host(repos: FakeRepo[], triggers: object[] = []) {
  const at = await linkedActions(repos, { triggers })
  // Limits count by the clock's minute; start one, and move on by whole ones.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-01T00:00:01Z') })
  cleanups.push(() => at.db.close())
  let sent = 0
  const send = async (kind: string, payload: object) => {
    const raw = Buffer.from(JSON.stringify({ installation: { id: 10 }, ...payload }))
    const reply = await at.app.receive(raw, {
      'x-github-event': kind,
      'x-github-delivery': `d${sent++}`,
      'x-hub-signature-256': `sha256=${createHmac('sha256', at.secret).update(raw).digest('hex')}`
    })
    expect(reply[0]).toBe(202)
    return reply[1]
  }
  /** A merged pull request in the repository, as an event names it. */
  const merged = (id: number, full_name: string) =>
    send('pull_request', {
      action: 'closed',
      repository: { id, full_name },
      sender: { id: 99, login: 'someone', type: 'User' },
      number: ++sent,
      pull_request: { merged: true, title: 'Ship', closed_at: '2026-12-01T00:00:00Z' }
    })
  const added = (...repositories_added: FakeRepo[]) =>
    send('installation_repositories', { action: 'added', repositories_added })
  const removed = (...repositories_removed: FakeRepo[]) =>
    send('installation_repositories', { action: 'removed', repositories_removed })
  const find = (ref: string, botId = 'writer') => at.act({ botId, verb: 'find', ref, args: { of: 'place' } })
  const read = (ref: string) => at.act({ botId: 'writer', verb: 'read', ref, args: {} })
  const asked = (path: string) => at.github.calls.filter((c) => c.path === path).length
  const nextMinute = () => vi.setSystemTime(Date.now() + 60000)
  /** Once what runs behind the events has settled. */
  const settled = () => new Promise((resolve) => setTimeout(resolve, 20))
  return { ...at, merged, added, removed, find, read, asked, nextMinute, settled }
}

it('delivers by id and by the kept name without waiting for GitHub, whatever it then says', async () => {
  for (const answer of [429, 403, 'never'] as const) {
    const at = await host([repo(20, OLD)], [rule('by-id', 'github:10:20'), rule('by-name', OLD)])
    at.github.onName(() => (answer === 'never' ? new Promise(() => {}) : answer))
    expect(await at.merged(20, NEW)).toMatchObject({ count: 2 })
    await at.settled()
    expect(await at.find(OLD)).toEqual(only(20, OLD))
    // The next event after the limit asks again.
    at.github.onName(() => undefined)
    at.github.repos[0]!.full_name = NEW
    expect(await at.merged(20, NEW)).toMatchObject({ count: 2 })
    expect(at.asked('/repositories/20')).toBe(1)
    at.nextMinute()
    expect(await at.merged(20, NEW)).toMatchObject({ count: 2 })
    await vi.waitFor(async () => expect(await at.find(NEW)).toEqual(only(20, NEW)))
    expect(await at.merged(20, NEW)).toMatchObject({ count: 1 })
    expect(at.asked('/repositories/20')).toBe(2)
  }
})

it('takes no name from a late event, and wakes no rule on the repository that has that name now', async () => {
  const at = await host(
    [repo(20, NEW), repo(21, OLD)],
    [rule('by-id', 'github:10:20'), rule('other-by-name', OLD)]
  )
  expect(await at.merged(20, OLD)).toMatchObject({ count: 1 })
  await at.settled()
  expect(await at.find(NEW)).toEqual(only(20, NEW))
  expect(await at.find(OLD)).toEqual(only(21, OLD))
})

it('renames no row that was removed, or renamed again, while GitHub was asked', async () => {
  const at = await host([repo(20, OLD), repo(21, 'acme/b')])
  at.github.onName(async (id) => {
    await (id === 20
      ? at.removed(repo(20, OLD))
      : at.db.db.prepare("UPDATE gh_repos SET name='acme/newest' WHERE repo='21'").run())
  })
  await at.merged(20, NEW)
  await at.merged(21, 'acme/c')
  await at.settled()
  expect(at.db.db.prepare('SELECT repo,name FROM gh_repos').all()).toEqual([
    { repo: '21', name: 'acme/newest' }
  ])
})

it('ends with a repository removed when its added came first, or comes late', async () => {
  const at = await host([repo(21, OLD)], [rule('by-id', 'github:10:20')])
  const gone = repo(20, OLD)
  // Added under a name another repository has, then removed at once.
  await Promise.all([at.added(gone), at.removed(gone)])
  await at.settled()
  expect(await at.find('github:10:20')).toEqual(none)
  expect(await at.find(OLD)).toEqual(only(21, OLD))
  await at.added(gone)
  await at.settled()
  expect(await at.find('github:10:20')).toEqual(none)
  expect(await at.merged(20, OLD)).toMatchObject({ count: 0 })
})

it('takes a removed repository back once GitHub lists it, unless it is removed again meanwhile', async () => {
  const back = repo(20, NEW)
  const at = await host([back, repo(21, 'acme/b')])
  await at.removed(back)
  at.github.onList(async () => {
    vi.setSystemTime(Date.now() + 1000)
    await at.removed(back)
  })
  await at.added(back)
  await at.settled()
  expect(await at.find(NEW)).toEqual(none)
  at.github.onList(() => undefined)
  await at.added({ ...back, full_name: OLD })
  await vi.waitFor(async () => expect(await at.find(NEW)).toEqual(only(20, NEW)))
})

it('stops only what goes by a name two of the bot’s repositories have, until GitHub settles it', async () => {
  // 20 was renamed with no event, and 21 took its name; GitHub no longer answers for 20.
  const at = await host([repo(20, OLD), repo(30, OLD)], [rule('by-name', OLD), rule('scoped', OLD, 'scoped')])
  at.github.onName(() => 503)
  expect(await at.find(OLD)).toEqual(none)
  expect(await at.read(`${OLD}#5`)).toMatchObject({ ok: false, refusal: 'not_found' })
  for (const id of [20, 30]) {
    expect(await at.read(`github:10:${id}:5`)).toMatchObject({ result: { facts: { title: `in ${id}` } } })
  }
  // A bot that can't use 20 isn't held up by it.
  expect(await at.find(OLD, 'scoped')).toEqual(only(30, OLD))
  expect(await at.merged(30, OLD)).toMatchObject({ count: 1 })

  at.github.onName((id) => (id === 20 ? 404 : undefined))
  at.nextMinute()
  expect(await at.merged(30, OLD)).toMatchObject({ count: 1 })
  await vi.waitFor(async () => expect(await at.find(OLD)).toEqual(only(30, OLD)))
  expect(await at.merged(30, OLD)).toMatchObject({ count: 2 })
  expect(await at.find('github:10:20')).toMatchObject({ result: { matches: [{ ref: 'github:10:20' }] } })
  // Its next event names it again.
  at.github.onName(() => undefined)
  at.github.repos[0]!.full_name = NEW
  at.nextMinute()
  await at.merged(20, NEW)
  await vi.waitFor(async () => expect(await at.find(NEW)).toEqual(only(20, NEW)))
})
