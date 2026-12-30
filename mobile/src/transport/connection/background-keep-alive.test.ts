import { afterEach, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => {
  const listeners = new Map<string, () => void>()
  const state = { running: false, refuse: false }
  return {
    listeners,
    state,
    service: {
      addListener: (event: string, listener: () => void) => {
        listeners.set(event, listener)
        return { remove: () => void listeners.delete(event) }
      },
      start: () => (state.running = !state.refuse),
      stop: () => void (state.running = false),
      scheduleTick: () => {},
      runTimers: () => {}
    }
  }
})
vi.mock('../../../modules/apimes-relay-foreground/src', () => ({
  relayForegroundService: native.service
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

import { keepInBackground, startBackgroundKeepAlive, stopKeeping } from './background-keep-alive'
import { isKeptInBackground } from './background-kept-hosts'
import { createStableLogicalRpcClient } from './stable-logical-rpc-client'
import { FakeSession } from './mobile-endpoint-supervisor-test-fakes'

let stop = () => {}
afterEach(() => {
  stop()
  native.state.refuse = false
  vi.useRealTimers()
})

async function leaveWith(...hostIds: string[]) {
  vi.useFakeTimers()
  stop = startBackgroundKeepAlive()
  await vi.advanceTimersByTimeAsync(0)
  const givenUp: string[] = []
  const sessions = hostIds.map((hostId) => {
    const session = new FakeSession('connected')
    const client = createStableLogicalRpcClient(session, 'relay')
    const kept = keepInBackground(hostId, client, () => givenUp.push(hostId))
    return { session, kept }
  })
  return { sessions, givenUp }
}

const tickAfter = (ms: number) => {
  vi.setSystemTime(Date.now() + ms)
  native.listeners.get('onTick')?.()
}

// A connection held with no service behind it is never suspended, so its relay session leaks.
it('hands every connection back when Android refuses or ends the service', async () => {
  native.state.refuse = true
  const refused = await leaveWith('a')
  expect(refused.sessions[0]?.kept).toBe(false)
  expect(isKeptInBackground('a')).toBe(false)
  stop()
  native.state.refuse = false
  const { givenUp } = await leaveWith('a', 'b')
  native.listeners.get('onStopped')?.()
  expect(givenUp).toEqual(['a', 'b'])
  expect(isKeptInBackground('a')).toBe(false)
})

it('outlasts a short loss, gives up a computer that stays off, and ends with the last one', async () => {
  const { sessions, givenUp } = await leaveWith('a', 'b')
  sessions[0]?.session.publishState('disconnected')
  tickAfter(5 * 60_000)
  sessions[0]?.session.publishState('connected')
  tickAfter(14 * 60_000)
  expect(givenUp).toEqual([])
  sessions[0]?.session.publishState('disconnected')
  tickAfter(15 * 60_000)
  expect(givenUp).toEqual(['a'])
  expect(native.state.running).toBe(true)
  stopKeeping('b')
  expect(native.state.running).toBe(false)
})
