import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AndroidBackground } from '../../test-support/android-background'

const device = vi.hoisted((): { android: AndroidBackground | null } => ({ android: null }))
vi.mock('../../../modules/apimes-relay-foreground/src', () => ({
  get relayForegroundService() {
    return device.android?.service ?? null
  }
}))
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) }
}))
vi.mock('../../notifications/delivery-policy/notification-permissions', () => ({
  getNotificationPermissionState: async () => ({ granted: true })
}))
vi.mock('../../storage/preferences', () => ({ loadPushNotificationsEnabled: async () => true }))
vi.mock('../../notifications/delivery-policy/notification-delivery-preferences', () => ({
  loadNotificationDeliveryPreferences: async () => ({ keepRelayAliveInBackground: true })
}))

import { createListenerSet } from '../../../../src/shared/collections/listener-set'
import { publishConnectionRevival } from '../../diagnostics/connection/connection-revival-signal'
import { androidBackground } from '../../test-support/android-background'
import {
  keepInBackground,
  runKeptTimers,
  startBackgroundKeepAlive,
  stopKeeping
} from './background-keep-alive'
import { isAnyHostKeptInBackground, isKeptInBackground } from './background-kept-hosts'
import { connectivityHandoffs } from './connectivity-handoff'
import { createStableLogicalRpcClient } from './stable-logical-rpc-client'
import { FakeSession } from './mobile-endpoint-supervisor-test-fakes'

const MINUTE = 60_000
const accountListeners = createListenerSet()
let signInKey: string | null = null
let android: AndroidBackground
let stop = () => {}

beforeEach(async () => {
  android = androidBackground()
  device.android = android
  signInKey = 'sign-in-1'
  connectivityHandoffs.note({ isConnected: true, type: 'WIFI' })
  stop = startBackgroundKeepAlive({
    signInKey: () => signInKey,
    subscribe: accountListeners.subscribe
  })
  await android.pass(0)
})

afterEach(() => {
  stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function leaveWith(...computers: { id: string; openedBy?: string }[]) {
  const givenUp: string[] = []
  android.state.onScreen = false
  const sessions = computers.map((computer) => {
    const session = new FakeSession('connected')
    const client = createStableLogicalRpcClient(session, 'relay')
    keepInBackground(computer, client, () => givenUp.push(computer.id))
    return session
  })
  return { sessions, givenUp }
}

function comeBackTo(...hostIds: string[]) {
  android.state.onScreen = true
  hostIds.forEach(stopKeeping)
}

const isAtRest = () => !android.state.running && !android.hasAlarm() && !android.isAwake()

const network = (isConnected: boolean) => {
  connectivityHandoffs.note({ isConnected, type: isConnected ? 'WIFI' : 'NONE' })
  if (isConnected) {
    publishConnectionRevival('network-change')
  }
}

// A connection held with no service behind it is never suspended, so its relay session leaks.
it('hands every connection back when Android refuses or ends the service', async () => {
  android.state.refuses = true
  leaveWith({ id: 'a' })
  expect(isKeptInBackground('a')).toBe(false)
  android.state.refuses = false
  const { givenUp } = leaveWith({ id: 'a' }, { id: 'b' })
  android.endService()
  expect(givenUp).toEqual(['a', 'b'])
  expect(isAtRest()).toBe(true)
})

it('lets the liveness check of a kept connection run before the relay’s 5 minutes of silence', async () => {
  leaveWith({ id: 'a' })
  let checkedAt = android.now()
  let longestMs = 0
  setInterval(() => {
    longestMs = Math.max(longestMs, android.now() - checkedAt)
    checkedAt = android.now()
  }, 20_000)
  await android.pass(60 * MINUTE)
  expect(android.now() - checkedAt).toBeLessThan(5 * MINUTE)
  expect(longestMs).toBeLessThan(5 * MINUTE)
  expect(android.state.awakeMs).toBeLessThan(6 * MINUTE)
  expect(android.state.running).toBe(true)
})

it('ends by itself when every computer stays off, and leaves nothing running', async () => {
  const { sessions, givenUp } = leaveWith({ id: 'a' }, { id: 'b' })
  await android.pass(10 * MINUTE)
  sessions.forEach((session) => session.publishState('disconnected'))
  await android.pass(14 * MINUTE)
  expect(givenUp).toEqual([])
  await android.pass(MINUTE)
  expect(givenUp).toEqual(['a', 'b'])
  expect(isAtRest()).toBe(true)
})

it('ends after 15 minutes without a network though no connection says it is gone', async () => {
  const { givenUp } = leaveWith({ id: 'a' })
  await android.pass(7 * MINUTE)
  const awakeMs = android.state.awakeMs
  network(false)
  await android.pass(14 * MINUTE)
  expect(givenUp).toEqual([])
  expect(android.state.awakeMs - awakeMs).toBeLessThan(1_000)
  await android.pass(MINUTE)
  expect(givenUp).toEqual(['a'])
  expect(isAtRest()).toBe(true)
})

it('checks connections again as the network returns, and goes on keeping them', async () => {
  const { givenUp } = leaveWith({ id: 'a' })
  await android.pass(MINUTE)
  network(false)
  await android.pass(10 * MINUTE)
  let probedAt = 0
  setTimeout(() => (probedAt = android.now()), 4_000)
  const returnedAt = android.now()
  network(true)
  await android.pass(20 * MINUTE)
  expect(probedAt - returnedAt).toBe(4_000)
  expect(givenUp).toEqual([])
  expect(android.state.running).toBe(true)
})

it('gives up one computer on time while another keeps coming and going', async () => {
  const { sessions, givenUp } = leaveWith({ id: 'off' }, { id: 'flaky' })
  sessions[0]?.publishState('disconnected')
  // Every 50 s: sooner than any check a change of state would ask for.
  for (let change = 0; change < 18; change++) {
    expect(givenUp).toEqual([])
    sessions[1]?.publishState(change % 2 ? 'connected' : 'disconnected')
    await android.pass(50_000)
  }
  expect(givenUp).toEqual(['off'])
  expect(android.state.running).toBe(true)
})

it('lets go of everything on return, and nothing of that round reaches the next', async () => {
  const { sessions } = leaveWith({ id: 'a' })
  Object.assign(sessions[0] ?? {}, { getLastInboundAt: () => 0 })
  await android.pass(150_000)
  expect(android.isAwake()).toBe(true)
  const earlier = android.serviceRound()
  comeBackTo('a')
  expect(isAtRest()).toBe(true)

  // The earlier round's verdict on silence was due 10 s after its check.
  await android.pass(5_000)
  const next = leaveWith({ id: 'a' })
  Object.assign(next.sessions[0] ?? {}, { getLastInboundAt: () => 0 })
  await android.pass(30_000)
  expect(android.isAwake()).toBe(false)
  android.deliverTick(earlier)
  expect(android.isAwake()).toBe(false)
  comeBackTo('a')
  await android.pass(0)
  runKeptTimers(5_000)
  expect(isAtRest()).toBe(true)
})

it('keeps the next round when the end of the last one’s service arrives late', async () => {
  leaveWith({ id: 'a' })
  const earlier = android.serviceRound()
  comeBackTo('a')
  const { givenUp } = leaveWith({ id: 'a' })
  android.deliverStopped(earlier)
  expect(givenUp).toEqual([])
  expect(isKeptInBackground('a')).toBe(true)
  expect(android.state.running).toBe(true)
  expect(android.hasAlarm()).toBe(true)
  android.endService()
  expect(givenUp).toEqual(['a'])
  expect(isAtRest()).toBe(true)
})

it('stops keeping an account’s computers the moment it is signed out, but not scanned ones', async () => {
  const { givenUp } = leaveWith({ id: 'account', openedBy: 'sign-in-1' }, { id: 'scanned' })
  await android.pass(MINUTE)
  signInKey = null
  accountListeners.notify()
  expect(givenUp).toEqual(['account'])
  expect(android.state.running).toBe(true)
  stopKeeping('scanned')
  expect(isAtRest()).toBe(true)

  // Their removal takes a while; leaving meanwhile must not keep them again.
  leaveWith({ id: 'account', openedBy: 'sign-in-1' })
  expect(isAnyHostKeptInBackground()).toBe(false)
  expect(isAtRest()).toBe(true)
})

it('leaves no service or notice when the signed-out account had the only computers', async () => {
  const { givenUp } = leaveWith({ id: 'account', openedBy: 'sign-in-1' })
  signInKey = 'sign-in-2'
  accountListeners.notify()
  expect(givenUp).toEqual(['account'])
  expect(isAtRest()).toBe(true)
})
