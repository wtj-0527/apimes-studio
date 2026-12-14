import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../src/shared/branding/apimes-fork-mode'
import { createInMemoryAsyncStorage } from '../test-support/in-memory-async-storage'

let storage: ReturnType<typeof createInMemoryAsyncStorage>
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }))

beforeEach(() => {
  storage = createInMemoryAsyncStorage()
  setApimesUpstreamTestMode(false)
  vi.resetModules()
  vi.doMock('@react-native-async-storage/async-storage', () => ({ default: storage }))
})
afterEach(() => setApimesUpstreamTestMode(true))

it.each([true, false])(
  'migrates explicit push consent %s and respects later changes',
  async (enabled) => {
    await storage.setItem('orca:pushServiceNotificationsEnabled', String(enabled))
    const { readPushNotificationsPreference, savePushNotificationsEnabled } =
      await import('./preferences')
    expect(await readPushNotificationsPreference()).toEqual({ value: enabled, loaded: true })
    expect(await storage.getItem('apimes:pushServiceNotificationsEnabled')).toBe(String(enabled))
    await savePushNotificationsEnabled(!enabled)
    expect(await readPushNotificationsPreference()).toEqual({ value: !enabled, loaded: true })
  }
)

it('retains filters, registered hosts and pending removals after legacy storage is removed', async () => {
  const filters = {
    onlyWhenDesktopAway: false,
    onlyWhenAgentNeedsInput: true,
    sound: false,
    suppressWhileViewing: false
  }
  const hosts = { registeredHostIds: ['host-1'], pendingUnregisterHostIds: ['host-2'] }
  await storage.setItem('orca:notificationDeliveryPreferences', JSON.stringify(filters))
  await storage.setItem('orca:remotePushHostRegistrations', JSON.stringify(hosts))
  const { loadRemotePushHostRegistrations } = await import('./preferences')
  const { loadNotificationDeliveryPreferences } =
    await import('../notifications/delivery-policy/notification-delivery-preferences')
  expect(await loadNotificationDeliveryPreferences()).toEqual(filters)
  expect(await loadRemotePushHostRegistrations()).toEqual(hosts)
  await storage.removeItem('orca:notificationDeliveryPreferences')
  await storage.removeItem('orca:remotePushHostRegistrations')
  expect(await loadNotificationDeliveryPreferences()).toEqual(filters)
  expect(await loadRemotePushHostRegistrations()).toEqual(hosts)
})
