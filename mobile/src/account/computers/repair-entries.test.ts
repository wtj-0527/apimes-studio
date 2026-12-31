import { createElement, type ReactElement } from 'react'
import type { Href } from 'expo-router'
import { act, create } from 'react-test-renderer'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createFakeRpcClient } from '../../mobile-web-shell/test-support/bridge-host-test-fakes'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { ForceReconnect } from '../../transport/connection/rpc-client-context-contract'
import type { MobileConnectionPath } from '../../transport/connection/stable-logical-rpc-client'
import type { RelayHostReachability } from '../../transport/relay/relay-host-reachability'

// Every Reconnect and Re-pair of a computer that refuses this phone must end in the app asking it.
// The page runs its real host store and connection, which lack what the app's have.

const HOST = { id: 'host-1', name: 'Mac', endpoint: 'ws://127.0.0.1:1', lastConnected: 1 }
const seen = vi.hoisted(() => ({ routes: new Array<string>(), redials: 0 }))
const router = {
  push: (href: Href) => void seen.routes.push(`push ${String(href)}`),
  dismissTo: (href: Href) => void seen.routes.push(`dismissTo ${String(href)}`)
}

const link: {
  state: ConnectionState
  relay: RelayHostReachability
  path: MobileConnectionPath
  rejected: boolean
  listeners: Set<() => void>
} = {
  state: 'connected',
  relay: 'connecting',
  path: 'relay',
  rejected: false,
  listeners: new Set()
}
const answers = {
  getState: () => link.state,
  getRelayHostReachability: () => link.relay,
  getActivePath: () => link.path,
  isPairingRejected: () => link.rejected
}
const subscribe = (listener: () => void) => {
  link.listeners.add(listener)
  return () => void link.listeners.delete(listener)
}

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', constants: {} },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) }
}))
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  getItemAsync: async () => 'token',
  setItemAsync: async () => {},
  deleteItemAsync: async () => {}
}))
vi.mock('@react-native-async-storage/async-storage', () => {
  const read = (key: string) =>
    key === 'orca:hosts' ? JSON.stringify([{ ...HOST, publicKeyB64: 'mac-key' }]) : null
  return {
    default: {
      getItem: async (key: string) => read(key),
      multiGet: async (keys: string[]) => keys.map((key) => [key, read(key)]),
      setItem: async () => {},
      removeItem: async () => {},
      multiRemove: async () => {}
    }
  }
})

async function open(where: 'page' | 'app') {
  vi.resetModules()
  vi.doUnmock('../../host-catalog/host-store')
  vi.doMock('../../navigation/route-handoff', () => ({ useRouteHandoff: () => router }))
  const contract = await import('../../transport/connection/rpc-client-context-contract')
  vi.doMock('../../transport/connection/client-context', () => ({
    useRpcClientContext: contract.useOptionalRpcClientContext
  }))
  let wrap: (child: ReactElement) => ReactElement
  if (where === 'page') {
    vi.doMock('../../host-catalog/host-store', () => import('../../host-catalog/host-store.web'))
    const { publishPageHostProfile } =
      await import('../../mobile-web-shell/bridge/page-lifecycle/page-host-profile')
    publishPageHostProfile(HOST)
    const { RpcClientProvider } = await import('../../transport/connection/client-context.web')
    const client = { ...answers, onStateChange: subscribe, onConnectionPathChange: subscribe }
    // oxlint-disable-next-line typescript/consistent-type-assertions, react/no-children-prop -- SAFETY: the provider only subscribes to and reads these.
    wrap = (child) => createElement(RpcClientProvider, { client: client as never, children: child })
  } else {
    await (await import('../../host-catalog/host-store')).loadHosts()
    const value = {
      ...answers,
      subscribeAllHosts: subscribe,
      forceReconnect: async () => void (seen.redials += 1)
    }
    wrap = (child) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the hook reads only these.
      createElement(contract.RpcClientContext.Provider, { value: value as never }, child)
  }
  const { useForceReconnect } = await import('../../transport/connection/use-force-reconnect')
  const { repairComputer, takeComputerToAsk } = await import('./repair-computer')
  const shown: { reconnect: ForceReconnect } = { reconnect: null }
  function Screen() {
    shown.reconnect = useForceReconnect()
    return null
  }
  await act(async () => void create(wrap(createElement(Screen))))
  return { shown, takeComputerToAsk, repair: () => repairComputer(router, answers, HOST.id) }
}

const change = (next: Partial<typeof link>) =>
  act(async () => {
    Object.assign(link, next)
    link.listeners.forEach((listener) => listener())
  })

// The first load compiles every module; keep that out of the first test's time.
vi.stubGlobal('document', {
  visibilityState: 'visible',
  addEventListener: () => {},
  removeEventListener: () => {}
})

beforeAll(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await open('app')
  await open('page')
}, 60_000)

beforeEach(() => {
  Object.assign(link, { state: 'connected', relay: 'connecting', path: 'relay', rejected: false })
  link.listeners.clear()
  Object.assign(seen, { routes: [], redials: 0 })
})

it('sends a page’s tap to the app, which asks, once the computer refuses the phone', async () => {
  const page = await open('page')
  await change({ state: 'reconnecting', relay: 'unreachable' })
  expect(page.shown.reconnect).toBeNull()

  await change({ relay: 'credential-refused' })
  await page.shown.reconnect?.(HOST.id)
  page.repair()
  // The app turns this address into the request; Home would find nothing to ask.
  expect(seen.routes).toEqual(['push /pair-scan', 'push /pair-scan'])
})

it.each<[string, Partial<typeof link>]>([
  ['by Relay', { state: 'reconnecting', relay: 'credential-refused' }],
  ['on the same network', { state: 'auth-failed', path: 'lan' }],
  ['in its own words', { state: 'reconnecting', rejected: true }]
])('asks from any Reconnect in the app when refused %s', async (_how, refusal) => {
  const app = await open('app')
  await change(refusal)
  await app.shown.reconnect?.(HOST.id)
  expect([seen.routes, seen.redials]).toEqual([['dismissTo /'], 0])
  expect(app.takeComputerToAsk()).toMatchObject({ name: 'Mac', publicKeyB64: 'mac-key' })
})

it('only redials in the app while the computer is out of reach', async () => {
  const app = await open('app')
  await change({ state: 'reconnecting', relay: 'unreachable' })
  await app.shown.reconnect?.(HOST.id)
  expect([seen.routes, seen.redials]).toEqual([[], 1])
  expect(app.takeComputerToAsk()).toBeNull()
})

it('takes over Reconnect on the page of an older computer, whose own only redials', async () => {
  const { createBridgeNotifyForwarder } =
    await import('../../mobile-web-shell/host-streams/bridge-host-notify')
  const client = createFakeRpcClient()
  let refused = false
  const forward = createBridgeNotifyForwarder({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a foreground notice reads only these.
    options: { client, onReconnect: () => refused } as never,
    granted: [],
    initSent: () => true,
    route: () => null,
    onBackClaim: () => {},
    onTerminalKeyRailClaim: () => {},
    onConnectorReturnClaim: () => {}
  })
  const reconnect = () =>
    forward({ v: 1, type: 'notify', name: 'foreground', reason: 'app-resume' })
  reconnect()
  refused = true
  reconnect()
  expect(client.foregroundCalls).toEqual([['app-resume']])
})
