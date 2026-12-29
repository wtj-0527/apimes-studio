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
