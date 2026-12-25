import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { appendBatch } from './model'

const data = vi.hoisted(() => new Map<string, string>())
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => ({
    read: async (id: string) => data.get(id) ?? null,
    list: async () => [...data.keys()],
    write: async (id: string, value: string) => data.set(id, value),
    remove: async (id: string) => data.delete(id),
    discard: async (id: string, key: string) => data.delete(`${id}/${key}`)
  })
}))
vi.mock('expo-document-picker', () => ({}))
vi.mock('expo-file-system', () => ({}))
vi.mock('../platform/random-v4-uuid', () => ({}))
vi.mock('../host-catalog/host-store', () => ({
  loadHostCatalog: async () => [{ id: 'pc', name: 'PC' }]
}))
const id = 'd54046af-db2d-46dd-805f-e162c662f88a'
const key = 'f54046af-db2d-46dd-805f-e162c662f88a'
const visit = { action: 'visit', worktreeId: 'work', sessionId: 'chat', title: 'Chat' }
afterEach(() => {
  vi.useRealTimers()
})
beforeEach(() => {
  vi.useFakeTimers({ now: 1000 })
  data.clear()
  data.set(
    id,
    JSON.stringify({
      id,
      created: 1000,
      presentation: 'new',
      items: [{ name: '录音.m4a', size: 1, key }, { text: 'note' }]
    })
  )
  data.set(`${id}/${key}`, 'x')
})
it('claims each arrival once and persists removal and dismissal across restarts', async () => {
  const inbox = await import('./inbox')
  const arrivals = await Promise.all([
    inbox.refreshInbox('foreground'),
    inbox.refreshInbox('foreground')
  ])
  expect(arrivals.map((a) => a.batches.length)).toEqual([1, 0])
  await inbox.removeSharedItem(id, 0)
  expect(data.has(`${id}/${key}`)).toBe(false)
  await inbox.waitForPairing(id)
  vi.resetModules()
  const restored = await import('./inbox')
  expect((await restored.refreshInbox('foreground')).batches[0].items).toEqual([{ text: 'note' }])
  await restored.dismissShare(id)
  vi.resetModules()
  expect((await (await import('./inbox')).refreshInbox('foreground')).batches).toEqual([])
  expect(data.has(id)).toBe(false)
})
it('retains a dismissed offline draft across restart and imports it once in its chosen chat', async () => {
  const inbox = await import('./inbox')
  const next = await inbox.refreshInbox('foreground')
  await inbox.choose(next.batches[0], { ...visit, hostId: 'pc', computer: 'PC', used: 0 })
  await inbox.updateNote(id, 'offline')
  await inbox.dismissShare(id)
  vi.resetModules()
  const restored = await import('./inbox')
  expect((await restored.refreshInbox('foreground')).batches).toEqual([])
  expect((await restored.serveShare('pc', { ...visit, sessionId: 'other' })).batches).toEqual([])
  const [batch] = (await restored.serveShare('pc', visit)).batches!
  expect(batch.items[0]).toEqual({ name: '录音.m4a', size: 1, key })
  expect(data.get(`${id}/${key}`)).toBe('x')
  const draft = appendBatch('before', [], batch)
  expect(draft).toEqual({ text: 'before\nnote\noffline', applied: [id] })
  await restored.serveShare('pc', { ...visit, action: 'opened', id })
  const [again] = (await restored.serveShare('pc', visit)).batches!
  expect(appendBatch(draft.text, draft.applied, again)).toEqual(draft)
})

it('clears legacy unassigned arrivals', async () => {
  const restored = await import('./inbox')
  data.set(id, JSON.stringify({ id, created: 1000, items: [{ text: 'old' }] }))
  await restored.refreshInbox('foreground')
  expect(data.has(id)).toBe(false)
})

it('shows invalid arrivals once and discards the batch when its last item is removed', async () => {
  const inbox = await import('./inbox')
  data.set(
    id,
    JSON.stringify({ id, created: 1000, presentation: 'new', items: [{ error: 'read' }] })
  )
  expect((await inbox.refreshInbox('foreground')).batches[0].items).toEqual([{ error: 'read' }])
  expect((await inbox.refreshInbox('foreground')).batches).toEqual([])
  await inbox.removeSharedItem(id, 0)
  expect(data.has(id)).toBe(false)
})

it('retains an unaccepted file through a legacy completion and resumes after a process restart', async () => {
  const inbox = await import('./inbox')
  const batch = (await inbox.refreshInbox('foreground')).batches[0]
  await inbox.choose(
    { ...batch, note: 'caption' },
    { ...visit, hostId: 'pc', computer: 'PC', used: 1 }
  )
  const target = { ...visit, id, key }
  await inbox.serveShare('pc', { ...target, action: 'progress', bytes: 1 })
  vi.resetModules()
  const restored = await import('./inbox')
  const first = (await restored.serveShare('pc', visit)).batches![0]
  expect(first.items[0].transferred).toBe(1)
  expect(first.note).toBe('caption')
  await restored.serveShare('pc', { ...visit, action: 'remove', id })
  vi.resetModules()
  const reconnected = await import('./inbox')
  const retry = (await reconnected.serveShare('pc', visit)).batches![0]
  expect(retry.items).toEqual([{ key, name: '录音.m4a', size: 1, transferred: 1 }])
  expect(retry.note).toBeUndefined()
  expect(data.get(`${id}/${key}`)).toBe('x')
  await reconnected.serveShare('pc', { ...target, action: 'remove' })
  await reconnected.serveShare('pc', { ...visit, action: 'remove', id })
  expect((await reconnected.serveShare('pc', visit)).batches).toEqual([])
})
