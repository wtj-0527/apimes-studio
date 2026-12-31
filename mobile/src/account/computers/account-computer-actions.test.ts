import { createElement, type ComponentType } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HostProfile } from '../../host-catalog/host-profile'
import type { PhoneComputersState } from './phone-computers'

// Losing a pairing, and showing one person's computer to another: what the screens do around the list.

type App = {
  signInKey: string | null | undefined
  computers: PhoneComputersState
  stored: HostProfile[]
}
const fresh = vi.hoisted(() => (): App => ({
  signInKey: 'me',
  computers: { list: null, known: null, problem: null },
  stored: []
}))
const app = vi.hoisted((): { now: App } => ({ now: fresh() }))

vi.mock('expo-router', async () => {
  const { useEffect } = await import('react')
  return {
    useIsFocused: () => true,
    useFocusEffect: (effect: () => () => void) => useEffect(effect, [effect])
  }
})
vi.mock('../../host-catalog/host-store', () => ({
  loadHostCatalog: async () => app.now.stored,
  loadHosts: async () => app.now.stored,
  peekHosts: () => null
}))
vi.mock('../../host-catalog/host-metadata-store', () => ({ isLeftover: () => false }))
vi.mock('../../diagnostics/connection/connection-revival-signal', () => ({
  subscribeConnectionRevival: () => () => {}
}))
vi.mock('../phone-account', () => ({
  phoneAccount: { subscribe: () => () => {}, signInKey: () => app.now.signInKey }
}))
vi.mock('./phone-computers', () => ({
  phoneComputers: { subscribe: () => () => {}, getState: () => app.now.computers }
}))

const listed = (publicKey: string, name: string) => ({
  computerId: publicKey,
  publicKey,
  name,
  platform: 'darwin',
  online: true
})
const list = (...computers: ReturnType<typeof listed>[]): PhoneComputersState => ({
  list: {
    computers,
    keys: computers.map((one) => one.publicKey),
    unused: [],
    complete: true,
    settled: true
  },
  known: null,
  problem: null
})
const paired: HostProfile = {
  id: 'host-1',
  name: 'Studio Mac',
  endpoint: 'ws://192.168.1.2:6768',
  deviceToken: 'token',
  publicKeyB64: 'studio',
  lastConnected: 1
}

let drawn: ReactTestRenderer | undefined
async function draw<P extends object>(component: ComponentType<P>, props: P) {
  await act(async () => {
    const element = createElement(component, props)
    if (drawn) {
      drawn.update(element)
    } else {
      drawn = create(element)
    }
  })
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  app.now = fresh()
})
afterEach(async () => {
  await act(async () => drawn?.unmount())
  drawn = undefined
})

it('lists in the settings only what Home shows, and reads again once the account is known', async () => {
  const { useReadOnFocus, useShown, useShownHosts } = await import('./use-account-computers')
  const own = { ...paired, id: 'host-2', publicKeyB64: 'office', openedBy: 'me' }
  let reads = 0
  const read = () => ((reads += 1), () => {})
  let names: unknown
  const Page = () => {
    useReadOnFocus(read)
    names = [useShownHosts(), useShown(app.now.stored)].map((all) => all?.map((one) => one.id))
    return null
  }
  Object.assign(app.now, { signInKey: undefined, stored: [paired] })
  await draw(Page, {})
  expect(names).toEqual([['host-1'], ['host-1']])
  Object.assign(app.now, { signInKey: 'me', stored: [paired, own] })
  await draw(Page, {})
  expect(reads).toBe(2)
  expect(names).toEqual([
    ['host-1', 'host-2'],
    ['host-1', 'host-2']
  ])
  app.now.computers = list(listed('studio', 'Studio Mac'))
  await draw(Page, {})
  expect(names).toEqual([['host-1'], ['host-1']])
})

it('closes the sheet of a computer for good once the sign-in that brought it is over', async () => {
  const { useSheetHost } = await import('../../home/use-home-computer-actions')
  const mine = { ...paired, openedBy: 'me' }
  let sheet: ReturnType<typeof useSheetHost> | undefined
  const Home = ({ hosts }: { hosts: HostProfile[] }) => ((sheet = useSheetHost(hosts)), null)
  await draw(Home, { hosts: [mine] })
  await act(async () => sheet?.[1](mine))
  expect(sheet?.[0]).toBe(mine)
  await draw(Home, { hosts: [{ ...paired, openedBy: 'you' }] })
  expect(sheet?.[0]).toBeNull()
  await draw(Home, { hosts: [mine] })
  expect(sheet?.[0]).toBeNull()
  // One paired by code keeps its sheet, as ever.
  await act(async () => sheet?.[1](paired))
  await draw(Home, { hosts: [] })
  expect(sheet?.[0]).toBe(paired)
})
