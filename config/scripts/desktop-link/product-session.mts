import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { network } from './product-wire.mts'
import { DesktopPath, resumeSecret } from '../../../src/main/apimes/desktop-remote/desktop-path.ts'
import { socketCarrier } from '../../../src/main/apimes/desktop-remote/desktop-carrier.ts'
import { DesktopDelivery } from '../../../src/main/apimes/desktop-remote/desktop-delivery.ts'
import { newDesktopSessionId } from '../../../src/main/apimes/desktop-remote/desktop-authorization.ts'
import { authenticate } from '../../../src/main/apimes/desktop-remote/desktop-authenticate.ts'
import { E2EEChannel } from '../../../src/main/runtime/rpc/mobile/e2ee/e2ee-channel.ts'
function authority(side: string, renewed: () => void) {
  return {
    enabled: () => true,
    async request(action, body, operationId) {
      const serverNow = Date.now()
      if (action === 'watch') {
        await delay(10000, undefined, { ref: false })
        return { serverNow, changed: false }
      }
      renewed()
      return {
        ...body,
        operationId,
        side,
        serverNow,
        expiresAt: serverNow + 30000,
        planExpiresAt: serverNow + 300000,
        offlineUntil: serverNow + 300000
      }
    }
  }
}
const known = (deviceId: string, key: Uint8Array) => ({
  kind: 'found' as const,
  device: {
    deviceId,
    scope: 'runtime' as const,
    clientId: deviceId,
    callerFingerprint: 'test',
    credentialRevision: 0
  },
  devicePublicKeyB64: Buffer.from(key).toString('base64')
})
type Load = {
  receive: (raw: string, deliver: () => void) => void
  event: (message: object) => boolean
}
export async function session(
  dispatch,
  mbps = 3,
  binary?: (bytes: Uint8Array) => void,
  load?: Record<'host' | 'device', Load>
) {
  const net = await network(mbps)
  let loseReceipt: (() => void) | undefined
  const secret = resumeSecret()
  const sessionId = newDesktopSessionId(Date.now())
  let next = 0,
    renewals = 0,
    disconnects = 0,
    expected = false
  const pending = new Map()
  const activated = new WeakSet<object>()
  const fail = () => {
    throw new Error('session ended')
  }
  function endpoint(side) {
    const control = side === 'host' ? net.remote : net.client
    control.continuity = true
    control.resumable = true
    control.negotiate(
      authority(side, () => renewals++),
      control.grant.grantId,
      sessionId
    )
    const delivery = new DesktopDelivery(
      side,
      (raw) => {
        assert(control.live())
        if (typeof raw !== 'string') {
          assert(binary && side === 'host')
          return binary(raw)
        }
        const message = JSON.parse(raw)
        if (load?.[side].event(message)) {
          return
        }
        const { id, method, params, result, error } = message
        if (side === 'device') {
          const item = pending.get(id)
          assert(item)
          pending.delete(id)
          if (error) {
            item.reject(new Error(error))
          } else {
            item.resolve(result)
          }
          return
        }
        const respond = (value) => assert(delivery.send(JSON.stringify({ id, ...value })))
        void dispatch(method, params, control.live()).then(
          (result) => respond({ result }),
          (e) => respond({ error: e.message })
        )
      },
      fail
    )
    const path = new DesktopPath(side, sessionId, secret, delivery, {
      active(carrier) {
        control.connected(carrier.route)
        activated.add(carrier)
      },
      lost() {
        assert(expected)
        disconnects++
      },
      expire: fail,
      suspect: load ? () => {} : fail,
      live: control.live,
      online: () => control.online
    })
    control.onDataLost = () => {
      if (path.active?.route === 'relay') {
        path.drop(path.active)
      }
    }
    return { delivery, path, control }
  }
  const a = endpoint('device'),
    b = endpoint('host')

  async function change(route: string, hard = false) {
    if (hard) {
      expected = true
      a.path.pause()
      b.path.pause()
      await delay(200)
      expected = false
    }
    const [left, right] = await net.pair(route)
    let write
    const channel = new E2EEChannel(right, {
      requireV2: true,
      serverSecretKey: net.box.secretKey,
      resolveAuthenticatedDevice: () => null,
      resolveAuthenticatedDeviceKey: (deviceId) => known(deviceId, net.device.publicKey),
      onReady() {},
      onError: fail
    })
    right.onmessage = (e) => channel.handleRawMessage(e.data)
    const h = await authenticate(net.client, left, [])
    if (!net.remote.approved) {
      net.remote.connected(route)
      net.client.connected(route)
      assert((await Promise.all([net.remote.approved, net.client.approved])).every(Boolean))
    }
    const receive = (side: string, raw: string, deliver: () => void) =>
      load ? load[side].receive(raw, deliver) : deliver()
    const host = socketCarrier(
      route,
      channel.transcriptHashB64,
      right,
      (value) => {
        if (loseReceipt && JSON.parse(value).kind === 'text') {
          const lost = loseReceipt
          loseReceipt = undefined
          queueMicrotask(lost)
          return
        }
        write(value)
      },
      net.remote.full
    )
    const device = socketCarrier(
      route,
      h.transcriptHashB64(),
      left,
      (value) => left.send(h.channel.sealText(value)),
      net.client.full
    )
    channel.onMessage((value, reply) => {
      write = reply
      receive('host', value, () => b.path.receive(host, value))
    })
    left.onmessage = (e) => {
      const value = h.channel.openText(e.data)
      receive('device', value, () => a.path.receive(device, value))
    }
    right.onclose = () => {
      channel.destroy()
      b.path.drop(host)
    }
    left.onclose = () => a.path.drop(device)
    a.path.propose(device)
    const end = Date.now() + 15000
    while (!activated.has(device)) {
      assert(Date.now() < end)
      await delay(10)
    }
  }
  return {
    change,
    send: (side: string, body: string) => (side === 'host' ? b : a).delivery.send(body),
    binary: (bytes: Uint8Array) => a.delivery.send(bytes),
    outage: net.outage,
    backend: net.backend,
    revoke() {
      expected = true
      net.backend('revoke')
    },
    async restart(seconds: number) {
      const before = disconnects
      expected = true
      net.outage(true)
      await delay(seconds * 1000)
      assert.equal(disconnects, before + 2)
      expected = false
      const start = performance.now()
      net.outage(false)
      while (!net.client.paired || !net.remote.paired) {
        assert(performance.now() - start < 10000)
        await delay(10)
      }
      await change('relay')
      return performance.now() - start
    },
    live: () => net.client.live() || net.remote.live(),
    paired: () => net.remote.paired && net.client.paired,
    interruptReceipt(lost: () => void) {
      loseReceipt = lost
    },
    call(method, params, deadline = 30000) {
      const id = String(++next)
      const task = Promise.withResolvers()
      pending.set(id, task)
      assert(a.delivery.send(JSON.stringify({ id, method, params })))
      const expiry = setTimeout(() => task.reject(new Error('No RPC receipt')), deadline)
      return task.promise.finally(() => clearTimeout(expiry))
    },
    stats: () => ({ renewals, disconnects, leases: net.leases() }),
    close() {
      for (const end of [a, b]) {
        end.path.close()
      }
      net.close()
    }
  }
}
