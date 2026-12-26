import { once } from 'node:events'
import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import type { ServerResponse } from 'node:http'
import nacl from 'tweetnacl'
import { WebSocket, WebSocketServer } from 'ws'
import { desktopRelay } from '../../../cloud/apps/relay/src/desktop/desktop-relay.ts'
import { RelayAccountMeter } from '../../../cloud/apps/relay/src/accounts/relay-account-meter.ts'
import { DesktopControl } from '../../../src/main/apimes/desktop-remote/desktop-control.ts'
import { PeerSocket } from '../../../src/shared/apimes/p2p/peer-socket.ts'
import { rtc } from './rtc.mts'
const { generateKeyPair, createLocalJWKSet, exportJWK, SignJWT } = createRequire(
  new URL('../../../cloud/apps/relay/package.json', import.meta.url)
)('jose')
const hash = (v: Uint8Array) => createHash('sha256').update(v).digest('base64url')
export async function network(fast = false) {
  const device = nacl.sign.keyPair(),
    host = nacl.sign.keyPair(),
    box = nacl.box.keyPair()
  const grant = {
    grantId: randomUUID(),
    hostId: hash(box.publicKey).slice(0, 16),
    hostPublicKeyB64: Buffer.from(box.publicKey).toString('base64')
  }
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true })
  const jwks = createLocalJWKSet({
    keys: [{ ...(await exportJWK(publicKey)), kid: 'local', alg: 'ES256' }]
  })
  const issuer = 'https://issuer.invalid'
  let leases = 0
  let mode: 'ok' | '429' | '502' | 'timeout' | 'revoke' = 'ok'
  const pending = new Set<ServerResponse>()
  const release = () => {
    for (const response of pending) {
      response.destroy()
    }
    pending.clear()
  }
  const server = createServer((req, res) => {
    req.resume()
    const watch = req.url === '/desktop-watch'
    if (mode === 'timeout') {
      pending.add(res)
      res.once('close', () => pending.delete(res))
      return
    }
    if (mode === '429') {
      res.writeHead(429, { 'retry-after': '1' })
      res.end(JSON.stringify({ error: 'rate_limited' }))
      return
    }
    if (mode === '502') {
      res.writeHead(502)
      res.end()
      return
    }
    if (!watch) {
      leases++
    }
    setTimeout(
      () =>
        res.end(
          JSON.stringify({
            serverNow: Date.now(),
            revoked: mode === 'revoke' ? [{ grantId: grant.grantId, revision: 2 }] : [],
            suspended: []
          })
        ),
      watch ? 1000 : 0
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = `http://127.0.0.1:${server.address().port}`
  const startRelay = () =>
    desktopRelay(
      {
        role: 'combined',
        desktop: {
          sessionMbps: fast ? 120 : 3,
          accountMbps: fast ? 140 : 4,
          nodeMbps: fast ? 400 : 80,
          sessions: 2
        },
        authIssuer: issuer,
        publicUrl: url,
        accountReport: { url: `${url}/report`, secret: 'fixture' }
      },
      jwks,
      new RelayAccountMeter()
    )
  let relay = startRelay()
  server.on('upgrade', (r, s, b) => {
    if (!relay) {
      s.destroy()
      return
    }
    relay.sockets.handleUpgrade(r, s, b, relay.admit)
  })
  function control(side: string, key) {
    const api = {
      config: { relayDirectorUrl: url },
      userId: '1',
      current: () => true,
      publicKey: Buffer.from(key.publicKey).toString('base64url'),
      sign: (bytes) => nacl.sign.detached(bytes, key.secretKey),
      async call() {
        const now = Date.now()
        const ticket = await new SignJWT({
          grantId: grant.grantId,
          revision: 1,
          scope: 'desktop.remote',
          purpose: 'desktop-lease',
          deviceClass: 'desktop',
          hostId: grant.hostId,
          hostPublicKeyHash: hash(box.publicKey),
          hostKeyHash: hash(host.publicKey),
          deviceKeyHash: hash(device.publicKey),
          deviceId: hash(device.publicKey),
          side
        })
          .setProtectedHeader({ alg: 'ES256', kid: 'local' })
          .setIssuer(issuer)
          .setAudience('apimes-studio-desktop-v1')
          .setIssuedAt()
          .setSubject('1')
          .setExpirationTime('30s')
          .setJti(randomUUID())
          .sign(privateKey)
        return { ticket, serverNow: now, expiresAt: now + 30000, planExpiresAt: now + 30000 }
      }
    }
    return new DesktopControl(
      api,
      grant,
      side === 'host' ? { ...box, publicKeyB64: grant.hostPublicKeyB64 } : undefined
    )
  }
  const client = control('device', device),
    remote = control('host', host)
  await Promise.all([client.open(), remote.open()])
  async function pair(route: string) {
    if (route === 'relay') {
      return [client.dataLane(), remote.dataLane()]
    }
    if (route === 'direct') {
      const listener = new WebSocketServer({ host: '127.0.0.1', port: 0 })
      await once(listener, 'listening')
      const socket = new WebSocket(`ws://127.0.0.1:${listener.address().port}`)
      const [[other]] = await Promise.all([once(listener, 'connection'), once(socket, 'open')])
      listener.close()
      return [socket, other]
    }
    async function make() {
      const engine = await rtc([], (value) => socket.receive(`t${value}`))
      const socket = new PeerSocket({
        encode: () => '',
        decode: () => null,
        write(frame) {
          void engine
            .send(frame.slice(1))
            .then(() => socket.receive(`ack:${frame.length}`))
            .catch(() => socket.close())
        },
        dispose() {
          void engine.stop()
        }
      })
      return { socket, engine }
    }
    const [a, b] = await Promise.all([make(), make()])
    await a.engine.answer(await b.engine.offer(await a.engine.offer()))
    await Promise.all([a.engine.ready, b.engine.ready])
    a.socket.receive('ready')
    b.socket.receive('ready')
    return [a.socket, b.socket]
  }
  return {
    pair,
    box,
    device,
    client,
    remote,
    leases: () => leases,
    backend(next: typeof mode) {
      mode = next
      release()
    },
    outage(down: boolean) {
      if (down) {
        relay?.stop()
        relay = null
      } else {
        relay ??= startRelay()
      }
    },
    close() {
      client.close()
      remote.close()
      relay?.stop()
      release()
      server.closeAllConnections()
      server.close()
    }
  }
}
