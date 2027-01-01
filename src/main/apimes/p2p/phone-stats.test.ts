import { expect, it } from 'vitest'
import { PhoneStats, phoneStats } from './phone-stats'
import { APIMES_P2P_DIAGNOSTICS_METHODS } from '../../runtime/rpc/methods/apimes-p2p-diagnostics'
import type { RpcContext } from '../../runtime/rpc/core'

it('records one outcome per negotiation, including a successful partial ICE gather', () => {
  const stats = new PhoneStats()
  for (const reason of ['unsupported', 'busy', 'timeout', 'other'] as const) {
    const attempt = stats.start('session', 'link')
    attempt.end(reason)
    attempt.connected()
    attempt.end('lost')
  }
  // Neither end reached the other: the page reports the link lost before it ever opened.
  stats.start('session', 'link').end('lost')
  const slow = stats.start('session', 'link')
  slow.gatherExpired()
  slow.end('timeout')
  for (const reason of ['closed', 'lost'] as const) {
    const attempt = stats.start('session', 'link')
    attempt.gatherExpired()
    attempt.connected()
    attempt.connected()
    attempt.bytes(12)
    attempt.end(reason)
    attempt.end('lost')
  }
  expect(stats.snapshot().p2p?.session).toMatchObject({
    attempts: 8,
    connected: 2,
    dropped: 1,
    bytes: 24,
    failed: { unsupported: 1, busy: 1, other: 1, gather_timeout: 1, connect_timeout: 2 },
    connect_ms: { count: 2 },
    by_phone: { unknown: { attempts: 8, connected: 2 } }
  })
})

it('treats download expiry after opening as a normal close', () => {
  const stats = new PhoneStats()
  const download = stats.start('download', 'link')
  download.connected()
  download.end('timeout')
  expect(stats.snapshot().p2p?.download).toMatchObject({
    connected: 1,
    dropped: 0,
    failed: { connect_timeout: 0 }
  })
})

it('counts download expiry before opening as a connection timeout', () => {
  const stats = new PhoneStats()
  const download = stats.start('download', 'link')
  download.downloadAnswered(false)
  download.end('timeout')
  expect(stats.snapshot().p2p?.download).toMatchObject({
    connected: 0,
    dropped: 0,
    failed: { connect_timeout: 1, gather_timeout: 0 }
  })
})

it('counts a session authentication timeout after opening as a drop', () => {
  const stats = new PhoneStats()
  const session = stats.start('session', 'link')
  session.connected()
  session.end('timeout')
  expect(stats.snapshot().p2p?.session).toMatchObject({
    connected: 1,
    dropped: 1,
    failed: { connect_timeout: 0 }
  })
})

it('counts only the newest authenticated phone route and projects no device metadata', () => {
  const stats = new PhoneStats()
  const device = {
    scope: 'mobile' as const,
    deviceId: 'secret-phone',
    clientId: 'secret-client',
    credentialRevision: 0,
    callerFingerprint: 'secret-print'
  }
  const row = {
    ...device,
    name: 'secret-name',
    pairedAt: 1,
    lastSeenAt: 1,
    phoneInstallId: 'secret-install',
    pushRegistration: { registrationId: 'secret-reg', android: true, expiresAt: 1, filter: {} }
  }
  const direct = { transport: 'direct' as const }
  stats.authenticated(
    {
      device,
      connectionId: 'secret-relay',
      clientCapabilities: ['phone:iphone:secret-invalid'],
      transport: {
        transport: 'relay',
        relayHostId: 'secret-host',
        relayDeviceId: 'secret-phone',
        basisConnId: 'secret-id',
        credentialKind: 'resume'
      }
    },
    () => row
  )
  stats.authenticated(
    {
      device: { ...device, scope: 'runtime', deviceId: 'desktop' },
      connectionId: 'runtime',
      transport: direct
    },
    () => null
  )
  stats.authenticated(
    {
      device: { ...device, deviceId: 'browser' },
      connectionId: 'web',
      transport: { ...direct, hasUpgradeOrigin: true }
    },
    () => null
  )
  expect(stats.snapshot().phone_routes).toEqual({ relay: 1, lan: 0, p2p: 0 })
  stats.authenticated(
    {
      device,
      connectionId: 'secret-peer',
      transport: { ...direct, peerDeviceId: device.deviceId }
    },
    () => row
  )
  expect(stats.snapshot().phone_routes).toEqual({ relay: 0, lan: 0, p2p: 1 })
  const clientCapabilities: string[] = []
  stats.authenticated(
    { device, connectionId: 'secret-direct', transport: direct, clientCapabilities },
    () => row
  )
  clientCapabilities.push('phone:android_tablet:0.0.8')
  stats.closed('secret-peer')
  stats.start('download', 'secret-direct').connected()
  const snap = stats.snapshot()
  expect(snap.phone_routes).toEqual({
    relay: 0,
    lan: 1,
    p2p: 0,
    types: { lan: { 'android_tablet:0.0.8': 1 } }
  })
  expect(snap.p2p?.download.by_phone.android).toEqual({ attempts: 1, connected: 1 })
  expect(JSON.stringify(snap)).not.toContain('secret')
  stats.closed('secret-direct')
  expect(stats.snapshot().phone_routes).toEqual({ relay: 1, lan: 0, p2p: 0 })
})

it('excludes manual probes on a headless host while counting unsupported downloads', async () => {
  const method = APIMES_P2P_DIAGNOSTICS_METHODS.find((m) => m.name === 'p2pDiagnostics.open')!
  const ctx: RpcContext = {
    get runtime(): never {
      throw new Error('Headless negotiation requires no runtime')
    },
    clientKind: 'mobile',
    pairedDeviceId: 'secret-phone',
    connectionId: 'secret-link'
  }
  const args = { sessionId: 'secret-session', offerSdp: 'candidate:secret 192.0.2.1' }
  await method.handler(args, ctx)
  expect(phoneStats.snapshot().p2p).toBeUndefined()
  await method.handler({ ...args, download: true }, ctx)
  const snap = phoneStats.snapshot()
  expect(snap.p2p?.download).toMatchObject({ attempts: 1, failed: { unsupported: 1 } })
  expect(JSON.stringify(snap)).not.toMatch(/secret|192\.0\.2\.1|candidate/)
  phoneStats.acknowledge(snap.p2p?.batch_id)
})
