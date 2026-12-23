import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import { expect, it } from 'vitest'
import { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import { DesktopControl } from './desktop-control'
import { getOrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'

it.each([4005, 4003, 4004, 1006])('handles desktop close %i', async (code) => {
  let revoked = false
  let offline = false
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('no listener')
    }
    const origin = `http://127.0.0.1:${address.port}`
    const auth = getOrcaCloudAuthConfig(
      {
        APIMES_STUDIO_CLOUD_API_URL: origin,
        APIMES_STUDIO_CLOUD_CLIENT_ID: 'fixture',
        APIMES_STUDIO_RELAY_URL: origin
      },
      false,
      false
    )
    if (!auth.configured) {
      throw new Error('no local config')
    }
    const control = new DesktopControl(
      {
        config: auth.config,
        userId: '1',
        current: () => true,
        publicKey: 'public',
        sign: () => new Uint8Array(64),
        call: async () => ({
          ticket: 'fixture',
          expiresAt: 30000,
          planExpiresAt: 30000,
          serverNow: 0
        })
      },
      {
        grantId: 'id',
        deviceId: 'test',
        hostId: 'host',
        hostPublicKeyB64: 'host',
        hostKey: 'key',
        deviceKey: 'key',
        name: 'test'
      },
      undefined,
      () => {
        revoked = true
      },
      () => {
        offline = true
      }
    )
    server.once('connection', (s) => {
      s.once('message', () => {
        if (code !== 1006) {
          s.close(code)
          return
        }
        s.send(JSON.stringify({ type: 'leased', nonce: 'second' }))
        s.send(JSON.stringify({ type: 'ready' }))
      })
      s.send(JSON.stringify({ type: 'challenge', nonce: 'first' }))
    })
    if (code !== 1006) {
      await expect(control.open()).rejects.toThrow(
        code === 4005 ? 'desktop_account_limit' : 'closed'
      )
      expect(control.networkFailure).toBe(code === 4003)
      expect(revoked).toBe(code === 4004)
      expect(offline).toBe(code === 4003)
      return
    }
    const { data } = await control.open()
    const peer = new PeerSocket({
      encode: () => '',
      decode: () => null,
      write: () => {},
      dispose: () => {}
    })
    peer.receive('ready')
    control.bindPeer(peer)
    expect(peer.readyState).toBe(1)
    const closed = once(control.signal, 'abort')
    for (const s of server.clients) {
      s.terminate()
    }
    await closed
    expect(control.networkFailure).toBe(true)
    expect(peer.readyState).toBe(3)
    expect(data.readyState).toBe(3)
    expect(() => peer.send('late write')).toThrow()
  } finally {
    for (const s of server.clients) {
      s.terminate()
    }
    server.close()
  }
})
