// A repository is its installation and id; its name is only what GitHub last said it is called.
import { createHmac } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { linkedActions, type FakeRepo } from './github-actions-host.js'

const NEW = 'acme/new'
const OLD = 'acme/old'
const repo = (id: number, full_name: string): FakeRepo => ({ id, full_name, labels: [], issues: [] })
const find = (ref: string) => ({ botId: 'writer', verb: 'find', ref, args: { of: 'place' } })
const only = (id: number, name: string) => ({
  ok: true,
  result: { matches: [{ ref: `github:10:${id}`, label: name, exact: true }] }
})
const none = { ok: true, result: { matches: [] } }

async function host(repos: FakeRepo[], triggers: object[] = []) {
  const at = await linkedActions(repos, { triggers })
  let sent = 0
  /** A merged pull request in `repository`, as GitHub named it when it happened. */
  const merged = async (repository: { id: number; full_name: string }, number = 1) => {
    const raw = Buffer.from(
      JSON.stringify({
        action: 'closed',
        installation: { id: 10 },
        repository: { id: repository.id, full_name: repository.full_name },
        sender: { id: 99, login: 'someone', type: 'User' },
        number,
        pull_request: { merged: true, title: 'Ship', closed_at: new Date().toISOString() }
      })
    )
    const reply = await at.app.receive(raw, {
      'x-github-event': 'pull_request',
      'x-github-delivery': `d${sent++}`,
      'x-hub-signature-256': `sha256=${createHmac('sha256', at.secret).update(raw).digest('hex')}`
    })
    expect(reply[0]).toBe(202)
    return reply[1]
  }
  const lookups = () => at.github.calls.filter((c) => /^\/repositories\/\d+$/.test(c.path)).length
  return { ...at, merged, lookups }
}
const rule = (id: string, where: string) => ({
  id, automationId: id, botId: 'writer', source: 'github', event: 'pr_merged', graceMinutes: 10, in: [where]
})

it('keeps the current name when an event from before a rename comes late, and still delivers it', async () => {
  const { db, act, merged } = await host(
    [repo(20, NEW), repo(21, OLD)],
    [rule('by-id', 'github:10:20'), rule('other-by-name', OLD)]
  )
  try {
    // The old name is another repository's now: the late event must not wake that one's rule.
    expect(await merged({ id: 20, full_name: OLD })).toMatchObject({ count: 1 })
    expect(await act(find(NEW))).toEqual(only(20, NEW))
    expect(await act(find(OLD))).toEqual(only(21, OLD))
  } finally {
    db.close()
  }
})

it('takes a new name from GitHub, once for events that come together, and at most once a minute', async () => {
  const moved = repo(20, OLD)
  const { db, act, merged, lookups } = await host([moved], [rule('by-id', 'github:10:20')])
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    moved.full_name = NEW
    await Promise.all([1, 2, 3].map((n) => merged(moved, n)))
    expect(lookups()).toBe(1)
    expect(await act(find(NEW))).toEqual(only(20, NEW))
    expect(await act(find(OLD))).toEqual(none)
    for (const n of [4, 5]) {
      expect(await merged({ id: 20, full_name: OLD }, n)).toMatchObject({ count: 1 })
    }
    expect(lookups()).toBe(1)
    vi.setSystemTime(Date.now() + 61000)
    await merged({ id: 20, full_name: OLD }, 6)
    expect(lookups()).toBe(2)
    expect(await act(find(NEW))).toEqual(only(20, NEW))
  } finally {
    vi.useRealTimers()
    db.close()
  }
})

it('keeps the name it has and delivers the event when GitHub gives no answer', async () => {
  const { db, github, act, merged } = await host([repo(20, OLD)], [rule('by-id', 'github:10:20')])
  try {
    github.refuseNames(503)
    expect(await merged({ id: 20, full_name: NEW })).toMatchObject({ count: 1 })
    expect(await act(find(OLD))).toEqual(only(20, OLD))
  } finally {
    db.close()
  }
})

it('changes nothing once the repository was removed while GitHub was being asked', async () => {
  const { db, github, merged } = await host([repo(20, OLD)], [rule('by-id', 'github:10:20')])
  try {
    github.beforeName(() => db.db.prepare("DELETE FROM gh_repos WHERE repo='20'").run())
    expect(await merged({ id: 20, full_name: NEW })).toMatchObject({ count: 0 })
    expect(db.db.prepare('SELECT * FROM gh_repos').all()).toEqual([])
  } finally {
    db.close()
  }
})

it('resolves and acts on no shared name until GitHub says whose it is', async () => {
  const first = { ...repo(20, OLD), issues: [issue(5, 'first')] }
  const { db, github, act, merged } = await host([first], [rule('by-name', OLD)])
  try {
    // 20 was renamed with no event yet, and 21 took its name.
    first.full_name = NEW
    github.repos.push({ ...repo(21, OLD), issues: [issue(5, 'second')] })
    db.db.prepare("INSERT INTO gh_repos VALUES('10','21',?,'acme','7','host')").run(OLD)
    github.refuseNames(503)
    const read = (ref: string) => act({ botId: 'writer', verb: 'read', ref, args: {} })
    expect(await act(find(OLD))).toEqual(none)
    expect(await read(`${OLD}#5`)).toMatchObject({ ok: false, refusal: 'not_found' })
    expect(await merged({ id: 21, full_name: OLD })).toMatchObject({ count: 0 })
    // An id is never in doubt, whatever the repository was last called.
    expect(await read('github:10:20:5')).toMatchObject({ ok: true, result: { facts: { title: 'first' } } })
    expect(await read('github:10:21:5')).toMatchObject({ ok: true, result: { facts: { title: 'second' } } })

    github.refuseNames(null)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61000 })
    expect(await merged({ id: 21, full_name: OLD }, 2)).toMatchObject({ count: 1 })
    expect(await act(find(OLD))).toEqual(only(21, OLD))
    expect(await act(find(NEW))).toEqual(only(20, NEW))
  } finally {
    vi.useRealTimers()
    db.close()
  }
})

function issue(number: number, title: string) {
  return {
    number, title, body: '', state: 'open', state_reason: null, user: { login: 'stranger' }, labels: [], comments: []
  }
}
