import { createServer, type RequestListener } from 'node:http'
import { createServer as createTlsServer } from 'node:https'
import { once } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getMainHttpClient } from '../../network/http-client'
import { setDefaultProxySessionResolver } from '../../network/electron-default-proxy-session'
import { setNetworkProxySettingsSource } from '../../browser/network/execution-routes/browser-network-proxy-settings-source'
import { createSelfSignedCertForHost } from '../../network/node-env-proxy-fetch.test-fixture'
import { fetchTicket, type TicketTrace } from './desktop-ticket'

const cleanup: (() => void)[] = []
beforeEach(() => {
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY']) {
    vi.stubEnv(key, '')
    vi.stubEnv(key.toLowerCase(), '')
  }
})
afterEach(() => {
  cleanup.splice(0).forEach((stop) => stop())
  setDefaultProxySessionResolver(null)
  setNetworkProxySettingsSource(null)
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

async function setup(options: {
  proxy?: string
  viaProxy: (signal: AbortSignal) => Promise<Response>
  tls?: boolean
  status?: number
  answered?: () => void
}) {
  setDefaultProxySessionResolver(() => ({
    resolveProxy: async () => options.proxy ?? 'PROXY 192.0.2.1:7890',
    setProxy: async () => {}
  }))
  const direct: string[] = []
  const listener: RequestListener = (request, response) => {
    direct.push(String(request.headers.operation))
    response.statusCode = options.status ?? 200
    response.end('direct', options.answered)
  }
  let server = createServer(listener)
  if (options.tls) {
    server = createTlsServer(createSelfSignedCertForHost('127.0.0.1'), listener)
  }
  cleanup.push(() => {
    server.closeAllConnections()
    server.close()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('address')
  }
  const proxied: string[] = []
  vi.spyOn(getMainHttpClient(), 'fetch').mockImplementation((_url, init) => {
    proxied.push(String(new Headers(init?.headers).get('operation')))
    return options.viaProxy(init!.signal!)
  })
  const trace: TicketTrace = { step: 'send', deadline: performance.now() + 4000 }
  let operation = 0
  const url = new URL(`${options.tls ? 'https' : 'http'}://127.0.0.1:${address.port}/`)
  const run = (signal = AbortSignal.timeout(10_000)) =>
    fetchTicket(url, () => ({ headers: { operation: String(++operation) } }), signal, trace)
  return { run, trace, direct, proxied }
}
const failing = (name: string) => () => Promise.reject(new Error(`net::ERR_${name}`))
const hanging = (signal: AbortSignal) =>
  new Promise<Response>((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  )

it.each(['PROXY_CONNECTION_FAILED', 'TUNNEL_CONNECTION_FAILED', 'CONNECTION_RESET'])(
  'asks once more without a dead system proxy after %s, as a new operation',
  async (name) => {
    const { run, trace, direct, proxied } = await setup({ viaProxy: failing(name) })
    expect(await (await run()).text()).toBe('direct')
    expect(proxied).toEqual(['1'])
    expect(direct).toEqual(['2'])
    expect(trace).toMatchObject({ systemProxy: true, direct: true })
  }
)

it('goes around a system proxy that never answers, inside the 4s of a renewal', async () => {
  const { run, trace, direct } = await setup({ viaProxy: hanging })
  expect(await (await run(AbortSignal.timeout(4000))).text()).toBe('direct')
  expect(direct).toHaveLength(1)
  expect(trace.direct).toBe(true)
})

it.each([401, 403, 429, 503])('takes a %i through the proxy as the answer', async (status) => {
  const { run, direct, trace } = await setup({
    viaProxy: async () => new Response('{}', { status })
  })
  expect((await run()).status).toBe(status)
  expect(direct).toEqual([])
  expect(trace.direct).toBeUndefined()
})

it.each(['CERT_AUTHORITY_INVALID', 'SSL_PROTOCOL_ERROR', 'BLOCKED_BY_CLIENT'])(
  'never goes around the proxy after %s',
  async (name) => {
    const { run, direct } = await setup({ viaProxy: failing(name) })
    await expect(run()).rejects.toThrow(name)
    expect(direct).toEqual([])
  }
)

it.each(['settings', 'environment', 'no proxy'])(
  'does not bypass anything with %s',
  async (source) => {
    const { run, direct, trace } = await setup({
      viaProxy: failing('PROXY_CONNECTION_FAILED'),
      proxy: source === 'no proxy' ? 'DIRECT' : undefined
    })
    if (source === 'settings') {
      setNetworkProxySettingsSource(() => ({ httpProxyUrl: 'http://192.0.2.9:8080' }))
    } else if (source === 'environment') {
      vi.stubEnv('HTTP_PROXY', 'http://192.0.2.9:8080')
    }
    await expect(run()).rejects.toThrow('PROXY_CONNECTION_FAILED')
    expect(direct).toEqual([])
    expect(trace).toMatchObject({ systemProxy: false })
  }
)

it('still verifies the certificate on the direct request', async () => {
  const { run, direct } = await setup({ viaProxy: failing('CONNECTION_CLOSED'), tls: true })
  await expect(run()).rejects.toThrow()
  expect(direct).toEqual([])
})

// The network a proxy is there to avoid can refuse the direct request while the proxy is only slow.
it.each([
  ['a ticket', 200],
  ['a refusal', 410]
])('waits for %s from a slow proxy after a direct refusal', async (_, status) => {
  const refused = Promise.withResolvers<void>()
  const { run, trace, direct } = await setup({
    status: 403,
    answered: refused.resolve,
    viaProxy: async (signal) => {
      await refused.promise
      // ast-grep-ignore: test-no-real-time-wait -- the direct answer has to arrive over a real socket first.
      await new Promise((resolve) => setTimeout(resolve, 300))
      signal.throwIfAborted()
      return new Response('proxied', { status })
    }
  })
  const response = await run(AbortSignal.timeout(4000))
  expect([response.status, await response.text()]).toEqual([status, 'proxied'])
  expect(direct).toHaveLength(1)
  expect(trace.direct).toBe(false)
})
it.each([
  ['never answers', hanging],
  [
    'fails later',
    () =>
      new Promise<Response>((_, reject) =>
        setTimeout(() => reject(new Error('net::ERR_CONNECTION_RESET')), 2500)
      )
  ],
  ['is dead', failing('PROXY_CONNECTION_FAILED')]
])('returns the direct refusal in time when the proxy %s', async (_, viaProxy) => {
  const { run, trace } = await setup({ status: 403, viaProxy })
  const response = await run(AbortSignal.timeout(4000))
  expect([response.status, await response.text()]).toEqual([403, 'direct'])
  expect(trace.direct).toBe(true)
})
