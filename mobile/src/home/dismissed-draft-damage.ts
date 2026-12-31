import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useSyncExternalStore } from 'react'
import * as z from 'zod'
import { createListenerSet } from '../../../src/shared/collections/listener-set'
import { appKey } from '../storage/app-storage-names'

// Hashes only: which damaged drafts were already told and closed.
const DISMISSED_KEY = appKey('dismissedDraftDamage:v1')
const MOST_KEPT = 1_000
const idsSchema = z.array(z.string())

// Null until it is read, so nothing closed before shows for a moment.
let dismissed: readonly string[] | null = null
let reading: Promise<void> | null = null
const listeners = createListenerSet()

function decoded(raw: string | null): readonly string[] {
  try {
    return idsSchema.parse(JSON.parse(raw ?? '[]'))
  } catch {
    return []
  }
}

function readDismissed(): Promise<void> {
  reading ??= AsyncStorage.getItem(DISMISSED_KEY)
    .catch(() => null)
    .then((raw) => {
      dismissed = decoded(raw)
      listeners.notify()
    })
  return reading
}

export async function dismissDamage(ids: readonly string[]): Promise<void> {
  await readDismissed()
  dismissed = [...new Set([...(dismissed ?? []), ...ids])].slice(-MOST_KEPT)
  listeners.notify()
  await AsyncStorage.setItem(DISMISSED_KEY, JSON.stringify(dismissed)).catch(() => undefined)
}

export function useDismissedDamage(): readonly string[] | null {
  useEffect(() => void readDismissed(), [])
  return useSyncExternalStore(
    listeners.subscribe,
    () => dismissed,
    () => dismissed
  )
}

/** What to tell of: `retryable` may open at another try, `damaged` won't. A closed one is in neither. */
export function splitDamage(
  damaged: readonly string[],
  unopened: readonly string[],
  retried: ReadonlySet<string>,
  closed: readonly string[] | null
): { damaged: string[]; retryable: string[] } {
  if (!closed) {
    return { damaged: [], retryable: [] }
  }
  // One closed in its place stays closed once it is set aside, which adds `@<time>`.
  const isNew = (id: string) => !closed.includes(id) && !closed.includes(id.split('@')[0]!)
  const open = unopened.filter(isNew)
  return {
    damaged: [...damaged.filter(isNew), ...open.filter((id) => retried.has(id))],
    retryable: open.filter((id) => !retried.has(id))
  }
}
