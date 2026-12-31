import AsyncStorage from '@react-native-async-storage/async-storage'
import { useSyncExternalStore } from 'react'
import { createListenerSet } from '../../../../src/shared/collections/listener-set'
import { appKey } from '../../storage/app-storage-names'

/** Everything the owner can place after Feed, in the default order. */
export const HOME_DESTINATIONS = [
  'bots',
  'agents',
  'automations',
  'computers',
  'workspaces',
  'activity',
  'usage',
  'tasks',
  'artifacts'
] as const
export type HomeDestinationId = (typeof HOME_DESTINATIONS)[number]

/** How many of them get their own slot in the bar after Feed; the rest open from the More sheet. */
export const HOME_BAR_SLOTS = 4

/** Where More shows: a button in Feed's bar, or nowhere. Holding a tab opens it either way. */
export const HOME_MORE_ENTRY: 'header' | 'last-tab-hold' = 'header'

// v1 belongs to an older bar whose slots meant other pages, so it is never read or written.
export const HOME_TAB_ORDER_KEY = appKey('homeTabOrder:v2')

const isDestination = (value: unknown): value is HomeDestinationId =>
  HOME_DESTINATIONS.some((id) => id === value)

function parseIds(raw: string | null): unknown[] {
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** Unknown and repeated ids drop out; ones the saved order predates join the end, under More. */
export function decodeHomeTabOrder(raw: string | null): readonly HomeDestinationId[] {
  return [...new Set([...parseIds(raw).filter(isDestination), ...HOME_DESTINATIONS])]
}

/** `next`, then the ids another version of the app saved, which this one can't show. */
function encodeHomeTabOrder(next: readonly HomeDestinationId[], stored: string | null): string {
  const unknown = parseIds(stored).filter((id) => typeof id === 'string' && !isDestination(id))
  return JSON.stringify([...next, ...new Set(unknown)])
}

/** Applies a reorder of the listed ids; ones not listed (Artifacts, when no computer has it) keep their place. */
export function withListedOrder(
  order: readonly HomeDestinationId[],
  listed: readonly HomeDestinationId[]
): HomeDestinationId[] {
  let at = 0
  return order.map((id) => (listed.includes(id) ? listed[at++]! : id))
}

export const isDefaultHomeTabOrder = (order: readonly HomeDestinationId[]): boolean =>
  order.every((id, index) => id === HOME_DESTINATIONS[index])

let current: readonly HomeDestinationId[] = HOME_DESTINATIONS
// A choice made while the saved one is still loading wins over the stale read.
let revision = 0
let saved = current
let writeChain: Promise<void> = Promise.resolve()
const listeners = createListenerSet()

function publish(next: readonly HomeDestinationId[]): void {
  current = next
  listeners.notify()
}

/** Takes the boot batch's read, so the bar's first frame already has the saved order. */
export function seedHomeTabOrder(read: Promise<string | null>): void {
  void read.then(
    (raw) => {
      if (revision === 0 && raw !== null) {
        saved = decodeHomeTabOrder(raw)
        publish(saved)
      }
    },
    () => undefined
  )
}

export function setHomeTabOrder(next: readonly HomeDestinationId[], onFailure: () => void): void {
  const change = ++revision
  publish(next)
  writeChain = writeChain.then(async () => {
    try {
      const stored = await AsyncStorage.getItem(HOME_TAB_ORDER_KEY)
      await AsyncStorage.setItem(HOME_TAB_ORDER_KEY, encodeHomeTabOrder(next, stored))
      saved = next
    } catch {
      if (change === revision) {
        publish(saved)
        onFailure()
      }
    }
  })
}

const read = (): readonly HomeDestinationId[] => current

export function useHomeTabOrder(): readonly HomeDestinationId[] {
  return useSyncExternalStore(listeners.subscribe, read, read)
}
