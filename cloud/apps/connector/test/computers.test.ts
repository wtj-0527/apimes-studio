import { once } from 'node:events'
import { expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { accounts, helloBody, key32, machine, type Session } from './accounts.js'

it('opens a computer for its own account only, and tells it when that phone is signed out', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const t = await accounts()
  try {
    const desktop: Session = { id: '1', user: '7', kind: 'desktop', email: null }
    const phone: Session = { id: '2', user: '7', kind: 'phone', email: null, key: key32(5) }
    const computer = t.signIn(desktop)
    const mine = t.signIn(phone)
    const other = t.signIn({ ...phone, id: '3', user: '8' })
    const at = { 'x-apimes-studio-machine-id': machine(1) }
    const register = () =>
      t.call(
        computer,
        'PUT',
        '/v1/computers/this',
        { v: 1, name: 'Mac', platform: 'darwin', publicKey: key32(1) },
        at
      )
    expect((await register()).body).toMatchObject({
      openRequests: [],
      removedSessionIds: [],
      wake: { wakeUrl: 'ws://127.0.0.1/v1/connector/wake' }
    })
    expect((await t.call(computer, 'GET', '/v1/computers')).body).toEqual({ error: 'wrong_client' })
    expect((await t.call(mine, 'PUT', '/v1/computers/this', {}, at)).status).toBe(403)
    expect((await t.call(other, 'GET', '/v1/computers')).body.computers).toEqual([])
    const [listed] = (await t.call(mine, 'GET', '/v1/computers')).body.computers
    const path = `/v1/computers/${listed.computerId}/open`
    const ask = { v: 1, sealKey: key32(5), phonePass: 'pass' }
    expect((await t.call(other, 'POST', path, ask)).status).toBe(404)
    expect((await t.call(mine, 'POST', path, { ...ask, sealKey: key32(6) })).status).toBe(403)

    // The computer's one socket hears of the ask, though it runs no connector.
    const wake = await t.sign(desktop, 'wake', machine(1))
    const socket = new WebSocket(`ws://127.0.0.1:${t.port}/v1/connector/wake`, {
      headers: { authorization: `Bearer ${wake}` }
    })
    const frames: string[] = []
    socket.on('message', (data) => frames.push(data.toString()))
    await once(socket, 'open')
    const asked = await t.call(mine, 'POST', path, ask)
    expect(asked.status).toBe(202)
    expect((await t.call(mine, 'POST', path, ask)).body.requestId).toBe(asked.body.requestId)
    await vi.waitFor(() => expect(frames).toContain('{"type":"shares_changed"}'))
    expect((await register()).body.openRequests).toMatchObject([{ sessionId: '2', phonePass: 'pass' }])
    const request = `/v1/computers/opens/${asked.body.requestId}`
    expect((await t.call(other, 'GET', request)).status).toBe(404)
    const waited = t.call(mine, 'GET', `${request}?wait=1`)
    const opened = { v: 1, state: 'opened', sealedCode: 'code' }
    const elsewhere = { 'x-apimes-studio-machine-id': machine(2) }
    expect((await t.call(computer, 'PUT', request, opened, elsewhere)).status).toBe(404)
    expect((await t.call(computer, 'PUT', request, opened, at)).status).toBe(204)
    expect((await t.call(computer, 'PUT', request, opened, at)).body.error).toBe('request_closed')
    expect((await waited).body).toEqual(opened)

    // An outage of the sign-in service cuts no one off; a phone really signed out is told at once.
    t.state.up = false
    frames.length = 0
    await vi.advanceTimersByTimeAsync(41000)
    expect(socket.readyState).toBe(WebSocket.OPEN)
    t.state.up = true
    phone.ended = true
    await vi.advanceTimersByTimeAsync(21000)
    await vi.waitFor(() => expect(frames).toContain('{"type":"shares_changed"}'))
    expect((await register()).body.removedSessionIds).toEqual(['2'])
    // The computer's own sign-in ending closes its socket.
    desktop.ended = true
    const closed = once(socket, 'close')
    await vi.advanceTimersByTimeAsync(21000)
    expect((await closed)[0]).toBe(4401)
    // Signed out, it leaves the phones' list; signed in again, it is the same computer.
    const listedNow = async () => (await t.call(second, 'GET', '/v1/computers')).body.computers
    const second = t.signIn({ ...phone, id: '4', ended: false })
    expect(await listedNow()).toEqual([])
    const gone = await t.call(second, 'POST', path, ask)
    expect([gone.status, gone.body]).toEqual([404, { error: 'unknown_computer' }])
    t.state.up = false
    expect((await t.call(second, 'POST', path, ask)).status).toBeGreaterThanOrEqual(500)
    t.state.up = true
    const back = t.signIn({ ...desktop, id: '5', ended: false })
    const again = { v: 1, name: 'Mac', platform: 'darwin', publicKey: key32(1) }
    await t.call(back, 'PUT', '/v1/computers/this', again, at)
    expect(await listedNow()).toMatchObject([{ computerId: listed.computerId }])
    expect((await t.call(second, 'POST', path, ask)).status).toBe(202)
  } finally {
    vi.useRealTimers()
    t.close()
  }
})

it('takes a wake token on the socket only, and offers it only to a computer that asked', async () => {
  const t = await accounts()
  try {
    const desktop: Session = { id: '1', user: '7', kind: 'desktop', email: null }
    const token = await t.sign(desktop, 'connector', machine(1))
    const refused = new WebSocket(`ws://127.0.0.1:${t.port}/v1/connector/wake`, {
      headers: { authorization: `Bearer ${token}` }
    })
    refused.on('error', () => {})
    const [, response] = await once(refused, 'unexpected-response')
    expect(response.statusCode).toBe(401)
    const hello = (features: string[]) =>
      t.call(token, 'PUT', '/v1/connector/hello', helloBody([], features))
    expect((await hello([])).body.wake).toBeUndefined()
    expect((await hello(['connector-wake-v1'])).body.wake.safetyPollMs).toBe(120000)
  } finally {
    t.close()
  }
})

it("keeps a computer's poll and socket through a minute of checks, until its sign-in ends", async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const t = await accounts()
  try {
    t.state.phones = false
    const desktop: Session = { id: '1', user: '7', kind: 'desktop', email: null }
    const token = await t.sign(desktop, 'connector', machine(1))
    const hello = await t.call(token, 'PUT', '/v1/connector/hello', helloBody([]))
    const socket = new WebSocket(`ws://127.0.0.1:${t.port}/v1/connector/wake`, {
      headers: { authorization: `Bearer ${await t.sign(desktop, 'wake', machine(1))}` }
    })
    await once(socket, 'message')
    const ask = { v: 1, helloRev: hello.body.helloRev }
    const before = t.state.asked
    let answered = 0
    const poll = t.call(token, 'POST', '/v1/connector/poll', ask).then((reply) => {
      answered = reply.status
    })
    await vi.waitFor(() => expect(t.state.asked).toBe(before + 1))
    const asked = t.state.asked
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(20000)
      await vi.waitFor(() => expect(t.state.asked).toBe(asked + i + 1))
    }
    expect(answered).toBe(0)
    expect(socket.readyState).toBe(WebSocket.OPEN)
    desktop.ended = true
    const closed = once(socket, 'close')
    await vi.advanceTimersByTimeAsync(20000)
    expect((await closed)[0]).toBe(4401)
    await poll
    expect(answered).toBe(401)
  } finally {
    vi.useRealTimers()
    t.close()
  }
})

it("passes a computer's ask to its own account's updated computers only, and never as a phone's", async () => {
  const t = await accounts(true)
  try {
    const first: Session = { id: '1', user: '7', kind: 'desktop', email: null }
    const mine = t.signIn(first)
    const target = t.signIn({ ...first, id: '2' })
    const stranger = t.signIn({ ...first, id: '3', user: '8' })
    const phone = t.signIn({ id: '4', user: '7', kind: 'phone', email: null, key: key32(5) })
    const register = (token: string, n: number, more: object = { opensToComputers: true }) =>
      t.call(
        token,
        'PUT',
        '/v1/computers/this',
        { v: 1, name: `Mac ${n}`, platform: 'darwin', publicKey: key32(n), ...more },
        { 'x-apimes-studio-machine-id': machine(n) }
      )
    await register(mine, 1)
    // The pass that is good for the connector alone does all the sign-in's token does here.
    const only = t.signIn(first, 'account')
    expect((await register(only, 1)).status).toBe(200)
    await register(target, 2, {})
    const listed = async (token: string) =>
      (await t.call(token, 'GET', '/v1/computers')).body.computers as {
        name: string
        computerId: string
      }[]
    const id = (await listed(mine)).find(({ name }) => name === 'Mac 2')!.computerId
    const path = `/v1/computers/${id}/open`
    const signed = { payload: 'cGF5bG9hZA', deviceKey: 'A'.repeat(43), signature: 'B'.repeat(86) }
    const ask = { v: 1, ask: signed }
    expect((await t.call(mine, 'POST', path, ask)).body.error).toBe('computer_outdated')
    await register(target, 2)
    expect(await listed(stranger)).toEqual([])
    expect(await listed(only)).toHaveLength(2)
    expect((await t.call(stranger, 'POST', path, ask)).status).toBe(404)
    expect((await t.call(target, 'POST', path, ask)).status).toBe(404)
    expect((await t.call(phone, 'POST', path, ask)).status).toBe(400)

    const old = (await t.call(mine, 'POST', path, ask)).body.requestId
    const { requestId } = (await t.call(mine, 'POST', path, ask)).body
    const heard = (await register(target, 2)).body
    expect(heard.openRequests).toEqual([])
    expect(heard.computerAsks).toMatchObject([{ requestId, accountId: '7', ask: signed }])
    const request = `/v1/computers/opens/${requestId}`
    expect((await t.call(mine, 'GET', `/v1/computers/opens/${old}`)).body.reason).toBe('expired')
    for (const token of [stranger, phone, target]) {
      expect((await t.call(token, 'GET', request)).status).toBe(404)
    }
    const opened = { v: 1, state: 'opened', sealedCode: 'code' }
    const at = (n: number) => ({ 'x-apimes-studio-machine-id': machine(n) })
    expect((await t.call(mine, 'PUT', request, opened, at(1))).status).toBe(404)
    expect((await t.call(target, 'PUT', request, opened, at(2))).status).toBe(204)
    expect((await t.call(target, 'PUT', request, opened, at(2))).body.error).toBe('request_closed')
    expect((await t.call(mine, 'GET', request)).body).toEqual(opened)
    // It is no phone, so its sign-in ending is not the phones' list's to tell.
    first.ended = true
    expect((await register(target, 2)).body.removedSessionIds).toEqual([])
    const statuses: number[] = []
    for (let i = 0; i < 21; i++) {
      statuses.push((await t.call(target, 'POST', path, ask)).status)
    }
    expect(statuses.at(-1)).toBe(429)
    expect((await t.call(stranger, 'POST', path, ask)).status).toBe(404)
  } finally {
    t.close()
  }
})

/** The phone's list once so many are online. Ids and times differ in every run. */
async function listedAs(
  phone: string,
  t: Awaited<ReturnType<typeof accounts>>,
  online: number
) {
  const read = async () => (await t.call(phone, 'GET', '/v1/computers')).body
  type Row = { publicKey: string; online: boolean }
  const on = (rows: Row[]) => rows.filter((row) => row.online).length
  await vi.waitFor(async () => expect(on((await read()).computers)).toBe(online))
  const { computers, ...rest } = await read()
  const rows = computers.map((row: Row) => ({
    ...row,
    computerId: row.publicKey === key32(1) ? 'computer-1' : 'computer-2',
    lastActiveAt: 1
  }))
  const byId = (a: { computerId: string }, b: typeof a) => a.computerId.localeCompare(b.computerId)
  return { ...rest, serverNow: 1, computers: rows.toSorted(byId) }
}

it('says for good that two copies of one machine are two, as the phone’s tests read it', async () => {
  const t = await accounts()
  const sockets: WebSocket[] = []
  try {
    const phone = t.signIn({ id: '9', user: '7', kind: 'phone', email: null, key: key32(5) })
    const start = async (n: number) => {
      const session: Session = { id: String(n), user: '7', kind: 'desktop', email: null }
      const at = { 'x-apimes-studio-machine-id': machine(n) }
      const body = { v: 1, name: 'Studio Mac', platform: 'darwin', publicKey: key32(n) }
      await t.call(
        t.signIn(session),
        'PUT',
        '/v1/computers/this',
        { ...body, installMark: 'a'.repeat(64) },
        at
      )
      const socket = new WebSocket(`ws://127.0.0.1:${t.port}/v1/connector/wake`, {
        headers: { authorization: `Bearer ${await t.sign(session, 'wake', machine(n))}` }
      })
      sockets.push(socket)
      await once(socket, 'open')
      return async () => {
        socket.close()
        await once(socket, 'close')
      }
    }
    const listed = (online: number) => listedAs(phone, t, online)
    const stop = await start(2)
    await stop()
    await start(1)
    const wiped = await listed(1)
    const stopAgain = await start(2)
    const bothOn = await listed(2)
    await stopAgain()
    const lists = { wiped, bothOn, copyOff: await listed(1) }
    await expect(`${JSON.stringify(lists, null, 2)}\n`).toMatchFileSnapshot('./copied-computers.json')
  } finally {
    sockets.forEach((socket) => socket.terminate())
    t.close()
  }
})

it('only guesses that a wiped computer still runs where nothing holds a connection', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const t = await accounts(false, '')
  try {
    const phone = t.signIn({ id: '9', user: '7', kind: 'phone', email: null, key: key32(5) })
    const register = (n: number) =>
      t.call(
        t.signIn({ id: String(n), user: '7', kind: 'desktop', email: null }),
        'PUT',
        '/v1/computers/this',
        {
          v: 1,
          name: 'Studio Mac',
          platform: 'darwin',
          publicKey: key32(n),
          installMark: 'a'.repeat(64)
        },
        { 'x-apimes-studio-machine-id': machine(n) }
      )
    await register(2)
    vi.advanceTimersByTime(60_000)
    await register(1)
    const justWiped = await listedAs(phone, t, 2)
    vi.advanceTimersByTime(310_000)
    await register(1)
    const lists = { justWiped, later: await listedAs(phone, t, 1) }
    await expect(`${JSON.stringify(lists, null, 2)}\n`).toMatchFileSnapshot('./guessed-computers.json')
  } finally {
    vi.useRealTimers()
    t.close()
  }
})

it('keeps both rows of one install, and forgets for good what joins two that both ran', async () => {
  const t = await accounts()
  try {
    const desktop: Session = { id: '1', user: '7', kind: 'desktop', email: null }
    const phone = t.signIn({ id: '9', user: '7', kind: 'phone', email: null, key: key32(5) })
    const tokens = ['1', '2', '3'].map((id) => t.signIn({ ...desktop, id }))
    const mark = 'a'.repeat(64)
    const register = async (n: number) => {
      // The registers' order is read from the clock.
      await new Promise((resolve) => setTimeout(resolve, 2))
      return t.call(
        tokens[n - 1]!,
        'PUT',
        '/v1/computers/this',
        { v: 1, name: 'Mac', platform: 'darwin', publicKey: key32(n), installMark: mark },
        { 'x-apimes-studio-machine-id': machine(n) }
      )
    }
    const listed = async () => {
      const { computers } = (await t.call(phone, 'GET', '/v1/computers')).body
      return computers
        .map((row: { publicKey: string; installMark?: string }) => [row.publicKey, row.installMark])
        .toSorted()
    }
    await register(1)
    await register(2)
    await register(2)
    // One may be the other after its data was wiped, which only its person can tell.
    expect(await listed()).toEqual([
      [key32(1), mark],
      [key32(2), mark]
    ])
    // The first is heard from again: a copy of the machine, not the machine before.
    await register(1)
    const both = [
      [key32(1), undefined],
      [key32(2), undefined]
    ]
    expect(await listed()).toEqual(both)
    await register(2)
    await register(2)
    expect(await listed()).toEqual(both)
    await register(3)
    expect(await listed()).toEqual([...both, [key32(3), undefined]])
  } finally {
    t.close()
  }
})
