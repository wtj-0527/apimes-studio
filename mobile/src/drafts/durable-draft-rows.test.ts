// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import {
  deviceStoreDraftBackend,
  durableDraftRow,
  type DurableDraftRowBackend
} from './durable-draft-rows'

afterEach(() => vi.useRealTimers())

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
