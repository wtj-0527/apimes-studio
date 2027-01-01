// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { encodeDeviceStoreValue } from '../device-store/device-store-value-codec'
import {
  publishPageDeviceStore,
  type PageDeviceStore
} from '../mobile-web-shell/bridge/page-storage/page-device-store'
import { workspaceScopedKey } from '../mobile-web-shell/page-storage/page-storage-keys'
import {
  loadMobileNativeChatDrafts,
  saveMobileNativeChatDraft,
  setMobileNativeChatDraftSource
} from '../session/native-chat/composer/drafts/mobile-native-chat-draft-persistence'
import type { MobileNativeChatSavedDraft } from '../session/native-chat/composer/drafts/mobile-native-chat-saved-drafts'
import { appKey } from '../storage/app-storage-names'
import {
  deviceStoreDraftBackend,
  dropDurableDraftRow,
  durableDraftRow,
  isDraftUnsaved,
  resetDurableDraftRowsForTests,
  type DurableDraftRowBackend
} from './durable-draft-rows'

const phone = vi.hoisted(() => ({ storage: new Map<string, string>() }))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => phone.storage.get(key) ?? null,
    setItem: async (key: string, value: string) => void phone.storage.set(key, value),
    removeItem: async (key: string) => void phone.storage.delete(key)
  }
}))

afterEach(() => {
  resetDurableDraftRowsForTests()
  publishPageDeviceStore(null)
  vi.useRealTimers()
})

it('persists failed draft edits and clears when storage recovers before hide', async () => {
  vi.useFakeTimers()
  let stored: unknown = null
  let available = false
  let current: string | null = null
  const backend: DurableDraftRowBackend = {
    read: async () => ({ ok: true, value: stored }),
    write: async (value) => {
      if (!available) {
        return false
      }
      stored = value
      return true
    }
  }
  const row = durableDraftRow('draft:chat:fixture:retry', {
    backend: () => backend,
    snapshot: () => current,
    restore: () => {}
  })
  const hide = async (): Promise<void> => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    await row.load()
  }

  await row.load()
  current = 'unsent reply'
  row.save('deferred')
  await vi.runOnlyPendingTimersAsync()
  await row.load()
  expect(stored).toBeNull()

  available = true
  await hide()
  expect(stored).toBe('unsent reply')

  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  available = false
  current = null
  row.save('immediate')
  await row.load()
  expect(stored).toBe('unsent reply')

  available = true
  await hide()
  expect(stored).toBeNull()
})

it('keeps a saved value that does not decode, also once the row is written again', async () => {
  const key = 'draft:commit:w:host::'
  const rows = new Map([[key, 'bm90IGd6aXA=']])
  const backend = deviceStoreDraftBackend(
    {
      available: () => true,
      read: async (_table, keys) => ({
        status: 'ok',
        values: keys.map((one) => rows.get(one) ?? null)
      }),
      write: async (_table, ops) => {
        for (const { key: one, value } of ops) {
          void (value === null ? rows.delete(one) : rows.set(one, value))
        }
        return { written: true }
      }
    },
    key
  )
  expect(await backend.read()).toEqual({ ok: true, value: null })
  expect([...rows]).toEqual([[key, 'bm90IGd6aXA=']])
  expect(await backend.write({ message: 'new' })).toBe(true)
  expect(await backend.read()).toEqual({ ok: true, value: { message: 'new' } })
  await backend.write(null)
  expect([...rows.values()]).toEqual(['bm90IGd6aXA='])
})

it('saves by itself what the store refused, once it takes it again', async () => {
  vi.useFakeTimers()
  const key = 'draft:commit:w:host::again'
  const stored: unknown[] = []
  let refuses = true
  const row = durableDraftRow(key, {
    backend: () => ({
      read: async () => ({ ok: true, value: null }),
      write: async (value) => {
        if (refuses) {
          throw new Error('no room')
        }
        stored.push(value)
        return true
      }
    }),
    snapshot: () => 'typed once',
    restore: () => {}
  })
  await row.load()
  row.save('deferred')
  await vi.advanceTimersByTimeAsync(1_000)
  expect(isDraftUnsaved(key)).toBe(false)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(isDraftUnsaved(key)).toBe(true)
  refuses = false
  await vi.advanceTimersByTimeAsync(30_000)
  expect([stored, isDraftUnsaved(key)]).toEqual([['typed once'], false])
  await vi.advanceTimersByTimeAsync(120_000)
  expect(stored).toEqual(['typed once'])
})

/** A page's store whose `unread` keys hold something that doesn't open. */
function pageStore(rows: Map<string, string>, unread: Set<string>): PageDeviceStore {
  return {
    available: () => true,
    read: async (_table, keys) => ({
      status: 'ok',
      values: keys.map((key) => (unread.has(key) ? null : (rows.get(key) ?? null))),
      unread: keys.filter((key) => unread.has(key))
    }),
    write: async (_table, ops) => {
      for (const { key, value } of ops) {
        unread.delete(key)
        void (value === null ? rows.delete(key) : rows.set(key, value))
      }
      return { written: true }
    }
  }
}

it.each(['while one is being written', 'while it waits to try again'])(
  'tries no draft of a removed computer again, dropped %s',
  async (when) => {
    vi.useFakeTimers()
    const writes: unknown[] = []
    let answer = (_written: boolean): void => {}
    const row = durableDraftRow('draft:chat:fixture:removed', {
      backend: () => ({
        read: async () => ({ ok: true, value: null }),
        write: (value) => {
          writes.push(value)
          return new Promise((resolve) => (answer = resolve))
        }
      }),
      snapshot: () => 'unsent',
      restore: () => {}
    })
    row.save('immediate')
    await vi.advanceTimersByTimeAsync(0)
    if (when === 'while it waits to try again') {
      answer(false)
      await vi.advanceTimersByTimeAsync(0)
    }
    dropDurableDraftRow('draft:chat:fixture:removed')
    answer(false)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(writes).toEqual(['unsent'])
  }
)

it('brings back a draft that opens at a later read, and types over none before that', async () => {
  vi.useFakeTimers()
  const key = 'draft:commit:w:host::later'
  const saved = encodeDeviceStoreValue('saved')
  const rows = new Map([[key, saved]])
  const unread = new Set([key])
  let typed: unknown = null
  const row = durableDraftRow(key, {
    backend: () => deviceStoreDraftBackend(pageStore(rows, unread), key),
    snapshot: () => typed,
    restore: (value) => {
      typed ??= value
    }
  })
  void row.load()
  row.save('immediate')
  await vi.advanceTimersByTimeAsync(500)
  expect([row.state(), typed, rows.get(key)]).toEqual(['pending', null, saved])
  unread.clear()
  await vi.advanceTimersByTimeAsync(1_000)
  expect([row.state(), typed, rows.get(key)]).toEqual(['loaded', 'saved', saved])
})

it('keeps the older chat drafts, and writes no others, while the newer ones do not open', async () => {
  vi.useFakeTimers()
  const key = 'draft:chat:w:'
  const legacyKey = workspaceScopedKey(appKey('terminalDrafts:'), 'host', 'w')
  const legacy = JSON.stringify({ chatDrafts: { tab: { text: 'older' } } })
  phone.storage.set(legacyKey, legacy)
  const rows = new Map([[key, 'damaged']])
  publishPageDeviceStore(pageStore(rows, new Set([key])))
  const drafts = new Map<string, MobileNativeChatSavedDraft>()
  setMobileNativeChatDraftSource({
    saved: () => drafts,
    restore: (scope, draft) => void drafts.set(scope, draft),
    move: () => {},
    held: () => []
  })
  const loading = loadMobileNativeChatDrafts('host', 'w')
  await vi.advanceTimersByTimeAsync(10_000)
  expect(await loading).toBe(true)
  expect([...drafts.values()].map(({ text }) => text)).toEqual(['older'])
  expect([rows.get(key), phone.storage.get(legacyKey)]).toEqual(['damaged', legacy])
  // Sent, so neither place may bring it back.
  drafts.clear()
  saveMobileNativeChatDraft('host\0w\0tab', 'immediate', true)
  await vi.advanceTimersByTimeAsync(1_000)
  expect([rows.has(key), phone.storage.has(legacyKey)]).toEqual([false, false])
})
