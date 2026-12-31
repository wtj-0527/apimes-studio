import { createElement, type ComponentType } from 'react'
import { act, create } from 'react-test-renderer'
import { expect, it, vi } from 'vitest'

// What a page, where sign-in is off, does more than before phone sign-in, counted at its edges: nothing.
const count = vi.hoisted(() => ({
  reads: 0,
  subscriptions: 0,
  requests: 0
}))

// The computers on the phone, how often they were read, and for which a page wants a connection.
const phone = vi.hoisted(() => ({
  stored: new Array<{ id: string; publicKeyB64: string; endpoint: string }>(),
  lists: 0,
  asked: new Array<string[]>()
}))
vi.mock('../../host-catalog/host-store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadHostCatalog: async () => ((phone.lists += 1), phone.stored),
  loadHosts: async () => ((phone.lists += 1), phone.stored)
}))
vi.mock('../../transport/connection/use-all-host-clients', async () => {
  const { useMemo } = await import('react')
  return {
    useAllHostClients: (ids: string[]) =>
      useMemo(() => (ids.length > 0 && phone.asked.push(ids), []), [ids])
  }
})
vi.mock('../../i18n/use-mobile-translation', () => ({ useMobileTranslation: () => () => '' }))

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', constants: {} },
  AppState: {
    currentState: 'active',
    addEventListener: () => ((count.subscriptions += 1), { remove: () => {} })
  }
}))
vi.mock('expo-constants', () => ({ default: { deviceName: 'Alex’s phone' } }))
vi.mock('expo-web-browser', () => ({}))
vi.mock('expo-crypto', () => ({}))
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  getItemAsync: async () => ((count.reads += 1), null)
}))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async () => ((count.reads += 1), null),
    multiGet: async () => ((count.reads += 1), [])
  }
}))
vi.mock('expo-router', () => ({
  useIsFocused: () => ((count.subscriptions += 1), true),
  useRouter: () => ({})
}))
vi.mock('../../diagnostics/connection/connection-revival-signal', () => ({
  subscribeConnectionRevival: () => ((count.subscriptions += 1), () => {})
}))

async function draw(component: ComponentType) {
  await act(async () => void create(createElement(component)))
}

async function load(signIn: boolean) {
  vi.resetModules()
  // A page's build takes the `.web` file; the system it reports is the phone's.
  if (signIn) {
    vi.doUnmock('../sign-in-service-url')
  } else {
    vi.doMock('../sign-in-service-url', () => import('../sign-in-service-url.web'))
  }
  Object.assign(count, { reads: 0, subscriptions: 0, requests: 0 })
  Object.assign(phone, { stored: [], lists: 0, asked: [] })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('__DEV__', true)
  // Even with addresses, a page has it off.
  vi.stubEnv('EXPO_PUBLIC_APIMES_ACCOUNT_SERVICE', 'https://login.example.com')
  vi.stubEnv('EXPO_PUBLIC_APIMES_COMPUTERS_SERVICE', 'https://computers.example.com')
  vi.stubGlobal('fetch', async () => ((count.requests += 1), new Response(null, { status: 503 })))
  const { phoneAccount } = await import('../phone-account')
  const { phoneComputers } = await import('./phone-computers')
  const hooks = await import('./use-account-computers')
  phoneAccount.start()
  phoneComputers.start(
    async () => {},
    async () => {}
  )
  const stored: never[] = []
  await draw(() => {
    expect(hooks.useShown(stored)).toBe(stored)
    hooks.useAccountComputersRefresh(true, true)
    return null
  })
  await phoneComputers.refresh()
}

it('reads, asks and listens to nothing in a page', async () => {
  await load(false)
  expect(count).toEqual({ reads: 0, subscriptions: 0, requests: 0 })
})

it('reads the computers once in a page, and leaves none out', async () => {
  await load(false)
  const { useRemotePushCapableHosts } =
    await import('../../notifications/push-registration/use-remote-push-capable-hosts')
  const { useTroubleshootDiagnostics } =
    await import('../../diagnostics/use-troubleshoot-diagnostics')
  let shown: unknown
  const Page = () => {
    const { resolved } = useRemotePushCapableHosts()
    shown = [resolved, useTroubleshootDiagnostics().hostEndpoints]
    return null
  }
  phone.stored = [{ id: 'scanned', publicKeyB64: 'key', endpoint: 'ws://192.168.1.2:6768' }]
  await draw(Page)
  expect(shown).toEqual([false, ['ws://192.168.1.2:6768']])
  expect(phone.asked).toEqual([['scanned']])
  expect(phone.lists).toBe(2)
  expect(count).toMatchObject({ reads: 0, subscriptions: 0, requests: 0 })
})

it('counts all of that where sign-in is on', async () => {
  await load(true)
  expect(count.reads).toBeGreaterThan(0)
  expect(count.requests).toBeGreaterThan(0)
  expect(count.subscriptions).toBeGreaterThan(0)
})
