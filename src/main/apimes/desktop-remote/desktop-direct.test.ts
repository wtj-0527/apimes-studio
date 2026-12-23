import { once } from 'node:events'
import { WebSocket, WebSocketServer } from 'ws'
import { expect, it } from 'vitest'
import nacl from 'tweetnacl'
import { selectDirect } from './desktop-direct'
import { authenticate } from './desktop-client'
import type { DesktopControl } from './desktop-control'
import { E2EEChannel } from '../../runtime/rpc/mobile/e2ee/e2ee-channel'

it('discards an unrelated host on an overlapping LAN and keeps only the authenticated connection', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  const host = nacl.box.keyPair()
  const device = nacl.sign.keyPair()
  const control = {
    grant: { grantId: 'fixture', hostPublicKeyB64: Buffer.from(host.publicKey).toString('base64') },
    api: { sign: (bytes: Uint8Array) => nacl.sign.detached(bytes, device.secretKey) }
  } as DesktopControl
  const lifetime = new AbortController()
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('no listener')
    }
    const origin = `ws://127.0.0.1:${address.port}`
    server.on('connection', (socket, req) => {
      const channel = new E2EEChannel(socket, {
        requireV2: true,
        transportContext: { transport: 'direct' },
        serverSecretKey: req.url === '/right' ? host.secretKey : nacl.box.keyPair().secretKey,
        resolveAuthenticatedDevice: () => null,
        resolveAuthenticatedDeviceKey: (deviceId) => ({
          kind: 'found',
          device: {
            deviceId,
            scope: 'runtime',
            clientId: deviceId,
            callerFingerprint: 'test',
            credentialRevision: 0
          },
          devicePublicKeyB64: Buffer.from(device.publicKey).toString('base64')
        }),
        onReady: () => {},
        onError: () => socket.close()
      })
      socket.onmessage = (e) => channel.handleRawMessage(String(e.data))
      socket.once('close', () => channel.destroy())
    })
    const clients: WebSocket[] = []
    const dial = (paths: string[]) =>
      selectDirect(
        paths,
        lifetime.signal,
        (s) => authenticate(control, s, []),
        async (path, signal) => {
          const s = new WebSocket(origin + path)
          clients.push(s)
          signal.addEventListener('abort', () => s.terminate(), { once: true })
          await once(s, 'open')
          return s
        }
      )
    expect(await dial(['/wrong'])).toBeNull()
    const result = await dial(['/wrong', '/right'])
    expect(result?.socket.url).toBe(`${origin}/right`)
    expect(clients.filter((s) => s.readyState === WebSocket.OPEN)).toEqual([result?.socket])
    lifetime.abort()
    expect(result?.socket.readyState).not.toBe(WebSocket.OPEN)
  } finally {
    for (const s of server.clients) {
      s.terminate()
    }
    server.close()
  }
})
