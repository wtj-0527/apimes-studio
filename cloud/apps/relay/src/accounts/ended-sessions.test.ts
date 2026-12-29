// Guards sign-out: a computer whose account session ended must lose the relay with its phones,
// and no answer from APIMes, or a renewed sign-in, may cost anyone their connection.
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import nacl from 'tweetnacl'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { WebSocket } from 'ws'
import { relayFixture } from '../connections/relay-host.test-support.js'
import { ENDED_SESSIONS_CHECK_MS } from './ended-sessions.js'

beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }))
afterEach(() => vi.useRealTimers())

async function fixture() {
  const ended = new Set<string>()
  const asked: string[][] = []
  let status = 200
  const apimes = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      if (req.url !== '/relay/ended-sessions' || req.headers.authorization !== 'Bearer relay-report-secret') {
        res.writeHead(404).end()
        return
      }
      const { sessionIds } = JSON.parse(body) as { sessionIds: string[] }
      asked.push(sessionIds)
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ended: sessionIds.filter((id) => ended.has(id)) }))
    })
  }).listen(0, '127.0.0.1')
  await once(apimes, 'listening')
  onTestFinished(() => {
    apimes.closeAllConnections()
    apimes.close()
  })
  const relay = await relayFixture({
    APIMES_STUDIO_RELAY_REPORT_URL: `http://127.0.0.1:${(apimes.address() as AddressInfo).port}/relay/report`,
    APIMES_STUDIO_RELAY_REPORT_SECRET: 'relay-report-secret'
  })
  relay.meter.apply({ maxPairedPhonesPerAccount: 3, blocked: [], requireAppAttestation: false })
  const check = async () => {
    const rounds = asked.length
    vi.advanceTimersByTime(ENDED_SESSIONS_CHECK_MS)
    await expect.poll(() => asked.length).toBe(rounds + 1)
    // The answer is applied after it arrives; a second trip to the relay outlasts it.
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return { ...relay, ended, asked, check, answer: (code: number) => (status = code) }
}

it('ends a signed-out computer with its phones, and refuses its unexpired token', async () => {
  const { host, sign, base, ended, asked, check } = await fixture()
  const { control, phone } = await host('', { sid: '41' })
  const { client, hello } = await phone('phone-1')
  expect(hello.ok).toBe(true)
  const { control: other } = await host('', { sid: '40' }, nacl.box.keyPair())
  await check()
  expect(asked).toEqual([['41', '40']])
  expect([control.ws.readyState, client.ws.readyState]).toEqual([WebSocket.OPEN, WebSocket.OPEN])

  ended.add('41')
  await check()
  // 4401 is what shipped computers already take as "get a new token".
  expect((await control.ended()).code).toBe(4401)
  expect((await client.ended()).code).toBe(4408)
  expect(other.ws.readyState).toBe(WebSocket.OPEN)
  const again = new WebSocket(`${base}/v1/host/control`, {
    headers: { authorization: `Bearer ${await sign({ sid: '41' })}` }
  })
  const [error] = (await once(again, 'error')) as [Error]
  expect(error.message).toContain('401')
  // Signing in again works at once.
  expect((await (await host('', { sid: '42' })).phone('phone-2')).hello.ok).toBe(true)
})

it('keeps everyone connected while APIMes cannot say, and catches up after', async () => {
  const { host, ended, check, answer } = await fixture()
  const { control, phone } = await host('', { sid: '41' })
  const { client } = await phone('phone-1')
  ended.add('41')
  for (const code of [404, 500, 503, 401]) {
    answer(code)
    await check()
    expect([control.ws.readyState, client.ws.readyState]).toEqual([WebSocket.OPEN, WebSocket.OPEN])
  }
  answer(200)
  await check()
  expect((await control.ended()).code).toBe(4401)
})

it('judges a computer by its latest token only', async () => {
  const { host, sign, ended, asked, check } = await fixture()
  const { control } = await host('', {})
  vi.advanceTimersByTime(ENDED_SESSIONS_CHECK_MS)
  control.send({ type: 'auth-refresh', relayJwt: await sign({ sid: '41' }) })
  await new Promise((resolve) => setTimeout(resolve, 50))
  await check()
  // Without a session in the token there was nothing to ask.
  expect(asked).toEqual([['41']])
  control.send({ type: 'auth-refresh', relayJwt: await sign({ sid: '42' }) })
  await new Promise((resolve) => setTimeout(resolve, 50))
  ended.add('41')
  await check()
  expect(asked.at(-1)).toEqual(['42'])
  expect(control.ws.readyState).toBe(WebSocket.OPEN)
})
