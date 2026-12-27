// @orca-isolated-worker
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { exportJWK } from 'jose'
import { expect, it, type TestContext } from 'vitest'
import { WebSocket } from 'ws'
import { loadRelayConfig } from '../config.js'
import { openInMemoryRelayDatabase } from '../database/database.js'
import { createRelayServer } from '../relay-server.js'
import { DesktopAdmission, desktopSource } from './desktop-admission.js'
import { credentials, proveHost, signingKeys } from './desktop-relay.test-support.js'

async function relayServer({ onTestFinished }: TestContext) {
  const keys = await signingKeys()
  const jwk = { ...(await exportJWK(keys.publicKey)), alg: 'ES256', kid: 'k' }
  const service = createServer((req, res) => {
    if (req.url === '/jwks') {
      res.end(JSON.stringify({ keys: [jwk] }))
    } else if (req.url === '/desktop-consume') {
      res.end(JSON.stringify({ serverNow: Date.now() }))
    }
  }).listen(0, '127.0.0.1')
  await once(service, 'listening')
  const api = `http://127.0.0.1:${(service.address() as AddressInfo).port}`
  const config = loadRelayConfig({
    APIMES_STUDIO_RELAY_PUBLIC_URL: 'https://relay.test',
    APIMES_STUDIO_RELAY_CELL_URL: 'https://relay.test',
    APIMES_STUDIO_RELAY_AUTH_ISSUER: 'https://issuer.test',
    APIMES_STUDIO_RELAY_JWKS_URL: `${api}/jwks`,
    APIMES_STUDIO_RELAY_REPORT_URL: `${api}/report`,
    APIMES_STUDIO_RELAY_REPORT_SECRET: 'x'.repeat(32),
    APIMES_STUDIO_RELAY_DESKTOP_ENABLED: 'true',
    APIMES_STUDIO_RELAY_ASSIGNMENT_SIGNING_KEY: 'x'.repeat(48),
    APIMES_STUDIO_RELAY_ADMIN_AUDIENCE: 'https://relay.test/v1/admin/drain',
    APIMES_STUDIO_RELAY_DEPLOY_SERVICE_ACCOUNT: 'deploy@example.com'
  })
  const { server } = createRelayServer(config, await openInMemoryRelayDatabase())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const sockets: WebSocket[] = []
  onTestFinished(() => {
    sockets.forEach((ws) => ws.terminate())
    for (const each of [server, service]) {
      each.close()
      ;(each as typeof service).closeAllConnections()
    }
  })
  const origin = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`
  async function dial(source: string, path = '/v1/desktop') {
    const ws = new WebSocket(origin + path, { headers: { 'x-forwarded-for': `${source}, 10.0.0.1` } })
    sockets.push(ws)
    const first = once(ws, 'message').catch(() => [])
    const status = await new Promise<number>((resolve) => {
      ws.once('open', () => resolve(101))
      ws.once('unexpected-response', (_, res) => resolve(res.statusCode ?? 0))
      ws.on('error', () => {})
    })
    return { ws, status, first }
  }
  const statuses = async (sources: string[]) =>
    (await Promise.all(sources.map((source) => dial(source)))).map(({ status }) => status)
  async function pair(source: string, account: string) {
    const owner = await credentials(Promise.resolve(keys))
    const connect = async (side: 'host' | 'device') => {
      for (;;) {
        const { ws, status, first } = await dial(source)
        if (status !== 101) {
          await delay(250)
          continue
        }
        const { nonce } = JSON.parse(String((await first)[0]))
        const signer = side === 'host' ? owner.host : owner.device
        ws.send(JSON.stringify(owner.proof(await owner.ticket(side, account), nonce, signer)))
        if (side === 'host') {
          await proveHost(ws, owner.box.secretKey)
        }
        const ready = new Promise<void>((resolve, reject) => {
          ws.on('message', (raw) => String(raw).includes('"ready"') && resolve())
          ws.once('close', reject)
        })
        return ready
      }
    }
    await Promise.all([connect('host'), connect('device')])
  }
  return { dial, statuses, pair }
}
const each = (count: number, address: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => address(i))

it('keeps slots for other sources and gives phones their own count', async (context) => {
  const { dial, statuses } = await relayServer(context)
  const first = await statuses(each(20, () => '192.0.2.1'))
  expect(first.filter((status) => status === 101)).toHaveLength(16)
  expect(new Set(await statuses(each(20, (i) => `198.51.100.${i}`)))).toEqual(new Set([101]))
  for (let i = 0; i < 40; i++) {
    const { ws } = await dial('192.0.2.2')
    if (ws.readyState === WebSocket.OPEN) {
      ws.close()
      await once(ws, 'close')
    }
  }
  expect((await dial('192.0.2.2')).status).toBe(429)
  expect((await dial('192.0.2.2', '/v1/connect/AAAAAAAAAAAAAAAA')).status).toBe(101)
})

it('connects 30 pairs behind one address within a few seconds', { timeout: 30000 }, async (context) => {
  const { pair } = await relayServer(context)
  const start = performance.now()
  await Promise.all(each(30, String).map((_, i) => pair('192.0.2.1', String(i + 1))))
  expect(performance.now() - start).toBeLessThan(20000)
})

it('makes room when every slot is taken, first for returning sources', async (context) => {
  const { pair, statuses } = await relayServer(context)
  await pair('192.0.2.1', '1')
  await statuses(each(64, (i) => `198.51.100.${i}`))
  expect(await statuses(['203.0.113.1', '192.0.2.1'])).toEqual([429, 101])
  await delay(2100)
  expect(new Set(await statuses(each(20, (i) => `203.0.113.${i}`)))).toEqual(new Set([101]))
})

it('shares slots and failures across a larger IPv6 network', async (context) => {
  const { dial, pair, statuses } = await relayServer(context)
  const near = (i: number) => `2001:db8:1:${i.toString(16)}::1`
  await pair(near(999), '1')
  const first = await statuses(each(64, near))
  expect(first.filter((status) => status === 101)).toHaveLength(32)
  expect(await statuses([near(100), near(999), '2001:db8:2::1'])).toEqual([429, 101, 101])
  expect(new Set(await statuses(each(20, (i) => `198.51.100.${i}`)))).toEqual(new Set([101]))
  await delay(2100)
  expect(new Set(await statuses(each(20, (i) => near(200 + i))))).toEqual(new Set([101]))
  for (let i = 0; i < 60; i++) {
    const { ws } = await dial(near(300 + i))
    if (ws.readyState === WebSocket.OPEN) {
      ws.close()
      await once(ws, 'close')
    }
  }
  expect(await statuses([near(400), near(999), '2001:db8:2::1'])).toEqual([429, 101, 101])
})

it('limits how often one account connects and runs four checks at a time', async () => {
  const admission = new DesktopAdmission()
  const connect = (source: string, account: string) => {
    const entry = admission.enter(source)!
    const allowed = entry.prove(account)
    entry.end()
    return allowed
  }
  const results = each(61, (i) => `192.0.2.${i}`).map((source) => connect(source, '1'))
  expect(results.filter(Boolean)).toHaveLength(60)
  expect(results.at(-1)).toBe(false)
  expect(connect('192.0.2.1', '2')).toBe(true)
  let running = 0
  let most = 0
  const check = () =>
    admission.check(async () => {
      most = Math.max(most, ++running)
      await delay(5)
      running--
    })
  const failed = admission.check(() => Promise.reject(new Error('unavailable')))
  await Promise.all([...each(20, String).map(check), expect(failed).rejects.toThrow('unavailable')])
  expect([most, running]).toEqual([4, 0])
})

it('treats one IPv6 network and mapped IPv4 addresses as one source', () => {
  expect(desktopSource('2001:db8:1:2::1')).toBe(desktopSource('2001:db8:1:2:ffff::9'))
  expect(desktopSource('2001:db8::1')).toBe('2001:db8:0:0')
  expect(desktopSource('2001:db8:1:3::1')).not.toBe(desktopSource('2001:db8:1:2::1'))
  expect(desktopSource('::ffff:192.0.2.1')).toBe('192.0.2.1')
  expect(desktopSource('::ffff:c000:201')).toBe('192.0.2.1')
})
