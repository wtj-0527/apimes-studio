import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { transferFile } from '../../../src/shared/agent-session/resumable-attachment-transfer'
import { mergeShares, readShareChunk } from './merge-shares'
import { incomingDraft, appendBatch, type Batch } from './model'

const data = vi.hoisted(() => new Map<string, string>())
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => ({
    read: async (id: string) => data.get(id) ?? null,
    chunk: async (batch: string, file: string, offset: number, size: number) => {
      const value = data.get(`${batch}/${file}`)
      if (value === undefined) {
        throw new Error('missing')
      }
      return btoa(value.slice(offset, offset + size))
    },
    list: async () => [...data.keys()],
    write: async (id: string, value: string) => data.set(id, value),
    remove: async (id: string) => data.delete(id),
    discard: async (id: string, key: string) => data.delete(`${id}/${key}`)
  })
}))
vi.mock('expo-document-picker', () => ({}))
vi.mock('expo-file-system', () => ({}))
vi.mock('../platform/random-v4-uuid', () => ({}))
const pc = { id: 'pc', name: 'PC' }
const hosts = vi.hoisted((): Record<'shown' | 'kept', { id: string; name: string }[]> => ({
  shown: [],
  kept: []
}))
vi.mock('../host-catalog/host-store', () => ({
  loadHostCatalog: async () => hosts.shown,
  loadKeptHosts: async () => hosts.kept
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
  hosts.shown = hosts.kept = [pc]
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
it('keeps an unfinished share when a newer one replaces it on screen', async () => {
  const inbox = await import('./inbox')
  const later = id.replace(/^./, 'e')
  await inbox.refreshInbox('foreground')
  data.set(
    later,
    JSON.stringify({ id: later, created: 2000, presentation: 'new', items: [{ text: 'later' }] })
  )
  expect((await inbox.refreshInbox('arrival')).batches.map((b) => b.id)).toEqual([later])
  await inbox.waitForPairing(id)
  expect((await inbox.refreshInbox('arrival')).batches).toEqual([])
  expect((await inbox.refreshInbox('foreground')).batches.map((b) => b.id)).toEqual([id])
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

it('keeps an unsent share for a computer that took this phone off, until it is back', async () => {
  const inbox = await import('./inbox')
  const [batch] = (await inbox.refreshInbox('foreground')).batches
  await inbox.serveShare('pc', visit)
  await inbox.choose(batch, { ...visit, hostId: 'pc', computer: 'PC', used: 0 })
  hosts.shown = []
  for (let day = 0; day < 10; day++) {
    vi.advanceTimersByTime(86400000)
    expect((await inbox.refreshInbox('foreground')).targets).toEqual([])
  }
  hosts.shown = [pc]
  expect((await inbox.refreshInbox('foreground')).targets).toHaveLength(1)
  expect((await inbox.serveShare('pc', visit)).batches).toMatchObject([
    { id, items: [{ key }, {}] }
  ])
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

function stagedChat() {
  let draft = 'my own words'
  let imported: readonly string[] = []
  const files = new Set<string>()
  const stage = (n: number, bytes: string, note = 'caption', name = 'voice.m4a') => {
    const batchId = id.replace(/^./, String(n))
    const file = key.replace(/^./, String(n))
    data.set(
      batchId,
      JSON.stringify({
        id: batchId,
        created: n,
        target: { ...visit, hostId: 'pc', computer: 'PC', used: 0 },
        items: [{ key: file, size: bytes.length, name }, { text: 'shared words' }],
        note
      })
    )
    data.set(`${batchId}/${file}`, bytes)
    return { id: batchId, key: file }
  }
  async function open() {
    const { serveShare } = await import('./inbox')
    const batches = (await serveShare('pc', visit)).batches!
    await mergeShares(batches, {
      live: () => true,
      imported: (batch) => imported.includes(batch),
      present: (file) => files.has(file),
      text: () => draft,
      call: (request) => serveShare('pc', { ...visit, ...request }),
      accept: (batch: Batch) => {
        const result = incomingDraft(draft, imported, batch, batch.items)!
        draft = result.text
        imported = result.applied
        for (const item of result.files) {
          files.add(item.key!)
        }
      }
    })
    return {
      text: draft,
      files: [...files],
      stored: (await serveShare('pc', visit)).batches!.map((b) => b.id)
    }
  }
  return { stage, open }
}

it('keeps one retryable original across three rejected arrivals and a page restart', async () => {
  data.clear()
  const { stage, open } = stagedChat()
  const first = stage(1, 'audio')
  stage(2, 'audio')
  stage(3, 'audio', 'caption', 'renamed.m4a')
  const expected = {
    text: 'my own words\nshared words\ncaption',
    files: [first.key],
    stored: [first.id]
  }
  expect(await open()).toEqual(expected)
  const upload = async (online: boolean) => {
    const { serveShare } = await import('./inbox')
    return transferFile({
      size: 5,
      resume: true,
      start: async () => ({ uploadId: first.key }),
      read: (offset, size) =>
        readShareChunk(
          (request) => serveShare('pc', { ...visit, ...request }),
          first.id,
          first.key,
          offset,
          size
        ),
      append: async (_id, _offset, bytes) => {
        if (!online) {
          throw new Error('interrupted')
        }
        return atob(bytes).length
      },
      commit: async () => ({ path: 'audio', name: 'voice.m4a', byteLength: 5 }),
      abort: async () => {},
      progress: () => {},
      cancelled: () => false
    })
  }
  await expect(upload(false)).rejects.toThrow('interrupted')
  vi.resetModules()
  expect(await open()).toEqual(expected)
  expect(await upload(true)).toEqual({ path: 'audio', name: 'voice.m4a', byteLength: 5 })
  const { serveShare } = await import('./inbox')
  await serveShare('pc', { ...visit, ...first, action: 'remove' })
  await serveShare('pc', { ...visit, id: first.id, action: 'remove' })
  expect((await serveShare('pc', visit)).batches).toEqual([])
  const next = stagedChat()
  const later = next.stage(4, 'audio')
  expect(await next.open()).toEqual({ ...expected, files: [later.key], stored: [later.id] })
})

it('prefers an unsent draft over an earlier timestamp, keeps different notes and preserves uncertain bytes', async () => {
  data.clear()
  const { stage, open } = stagedChat()
  const prefix = 'x'.repeat(120000)
  const original = stage(3, `${prefix}a`)
  await open()
  const note = stage(1, `${prefix}a`, 'second')
  const different = stage(4, `${prefix}b`)
  const unreadable = stage(5, `${prefix}a`)
  data.delete(`${unreadable.id}/${unreadable.key}`)
  expect(await open()).toEqual({
    text: 'my own words\nshared words\ncaption\nsecond',
    files: [original.key, different.key, unreadable.key],
    stored: [note.id, original.id, different.id, unreadable.id]
  })
  expect(data.has(`${note.id}/${note.key}`)).toBe(false)
})

it('persists first online creation and only renews an expired operation after confirmed absence', async () => {
  const { stageChoice, refreshInbox } = await import('./inbox')
  const { prepareCreation } = await import('./share-resolution')
  const { selectionKey } = await import('./share-directory')
  const { createStructuredAgentSessionOperationId } =
    await import('../../../src/shared/agent-session/lifecycle/operations/structured-agent-session-mutation')
  const first = 1766666666666
  const day = 86400000
  const choice = {
    ...visit,
    hostId: 'pc',
    computer: 'PC',
    used: 0,
    fresh: true,
    projectKey: 'project',
    sessionId: ''
  }
  const batch = {
    ...(await refreshInbox('foreground')).batches[0],
    created: first - 2 * day,
    intent: { key: selectionKey(choice), hostId: 'pc' }
  }
  await stageChoice(batch)
  vi.setSystemTime(first)
  const sessions = new Set<string>()
  const attempt = async (recover: (id: string) => Promise<boolean>) => {
    const previous = await stageChoice(batch)
    const next = await prepareCreation(
      batch,
      choice,
      previous,
      async () => 'codex',
      recover,
      (a) => stageChoice(batch, a)
    )
    const op = createStructuredAgentSessionOperationId(() => next.id, next.created)
    if (next.kind === 'create') {
      sessions.add(op)
    }
    return { op, kind: next.kind }
  }
  const unavailable = async () => {
    throw new Error('offline')
  }
  const initial = await attempt(unavailable)
  expect(initial.op.split('-')[0]).toBe(String(first))
  vi.setSystemTime(first + 1000)
  expect(await attempt(unavailable)).toEqual(initial)
  expect(sessions.size).toBe(1)
  vi.setSystemTime(first + 2 * day)
  await expect(attempt(unavailable)).rejects.toThrow('offline')
  expect((await attempt(async () => true)).kind).toBe('recovered')
  expect(sessions.size).toBe(1)
  sessions.clear()
  const renewed = await attempt(async () => false)
  expect(renewed.op).toBe(`${first + 2 * day}-${initial.op.split('-')[1]}`)
  expect(await attempt(unavailable)).toEqual(renewed)
  expect(sessions.size).toBe(1)
})

it('holds a two-image share for reselection when its verified connection is lost, then revoked', async () => {
  const inbox = await import('./inbox')
  const { selectionKey } = await import('./share-directory')
  const second = key.replace(/^./, 'a')
  const images = [key, second].map((key, i) => ({
    key,
    name: `${i}.png`,
    mime: 'image/png',
    size: 1
  }))
  const target = {
    ...visit,
    hostId: 'pc',
    computer: 'PC',
    used: 1,
    executionHost: 'runtime:remote'
  }
  const intent = { hostId: 'pc', key: selectionKey(target) }
  const batch = {
    ...(await inbox.refreshInbox('foreground')).batches[0],
    items: images,
    note: 'caption',
    intent
  }
  await inbox.stageChoice(batch)
  let live = true
  await inbox.choose(batch, target, () => live)
  expect((await inbox.serveShare('pc', visit)).batches).toEqual([])
  live = false
  expect(
    (await inbox.serveShare('pc', { ...visit, executionHost: 'runtime:remote' })).batches
  ).toEqual([])
  const restored = (await inbox.refreshInbox('foreground')).batches[0]
  expect(restored.target).toBeUndefined()
  expect(restored.intent).toMatchObject({ ...intent, resolved: { sessionId: target.sessionId } })
  hosts.shown = hosts.kept = [{ id: 'other', name: 'PC' }]
  const next = (await inbox.refreshInbox('foreground')).batches[0]
  expect(next).toMatchObject({ reselect: true, note: 'caption', items: images })
  expect(next.intent).toBeUndefined()
  await expect(inbox.choose(batch, target, () => true)).rejects.toThrow()
})

it('keeps both images and applies the caption once when a verified draft opens twice', async () => {
  const inbox = await import('./inbox')
  const { selectionKey } = await import('./share-directory')
  const target = { ...visit, hostId: 'pc', computer: 'PC', used: 1 }
  const second = key.replace(/^./, 'b')
  const batch = {
    ...(await inbox.refreshInbox('foreground')).batches[0],
    intent: { hostId: 'pc', key: selectionKey(target) },
    items: [key, second].map((key, i) => ({ key, name: `${i}.png`, size: 1, mime: 'image/png' })),
    note: 'caption'
  }
  data.set(`${id}/${second}`, 'y')
  await inbox.stageChoice(batch)
  await inbox.choose(batch, target, () => true)
  const { open } = stagedChat()
  const expected = { text: 'my own words\ncaption', files: [key, second], stored: [id] }
  expect(await open()).toEqual(expected)
  await inbox.serveShare('pc', { ...visit, action: 'opened', id })
  vi.resetModules()
  expect(await open()).toEqual(expected)
})

it('pins a previously empty Bot home to A across reconnects and refuses B without losing the draft', async () => {
  const { triage } = await import('../bots/send-to-bot/task-bot.test-fixture')
  const { canResumeChoice, selectionKey, selectedTarget } = await import('./share-directory')
  const inbox = await import('./inbox')
  const home = {
    ...visit,
    hostId: 'pc',
    computer: 'PC',
    used: 1,
    bot: triage,
    home: true,
    sessionId: '',
    installationId: 'install'
  }
  const a = { ...home, sessionId: 'chat' }
  const b = { ...home, sessionId: 'other' }
  const batch = {
    ...(await inbox.refreshInbox('foreground')).batches[0],
    intent: { hostId: 'pc', key: selectionKey(home) },
    note: 'caption'
  }
  expect(canResumeChoice({ ...batch, intent: { ...batch.intent, initialHome: true } }, home)).toBe(
    true
  )
  await inbox.stageChoice(batch)
  let connected = true
  const bound = await inbox.bindHomeSession(batch, a)
  const interrupted = (await inbox.refreshInbox('foreground')).batches[0]
  expect(interrupted).toMatchObject({
    reselect: true,
    intent: { key: selectionKey(a), resolved: { sessionId: 'chat' } }
  })
  expect(canResumeChoice(interrupted, a)).toBe(false)
  await inbox.choose(bound, a, () => connected)
  connected = false
  const restored = (await inbox.refreshInbox('foreground')).batches[0]
  expect(restored.intent).toMatchObject({
    key: selectionKey(a),
    resolved: { sessionId: 'chat', hostId: 'pc', worktreeId: 'work' }
  })
  await expect(inbox.stageChoice(batch, undefined, true)).rejects.toThrow()
  expect(selectedTarget([home, b], restored.intent?.key)).toBeUndefined()
  for (const other of [
    home,
    b,
    { ...a, installationId: 'replacement' },
    { ...a, executionHost: 'relay' }
  ]) {
    expect(canResumeChoice(restored, other)).toBe(false)
  }
  expect(canResumeChoice({ ...restored, intent: batch.intent }, home)).toBe(false)
  expect(canResumeChoice(restored, a)).toBe(true)
  await inbox.stageChoice(restored)
  await expect(inbox.choose(restored, b, () => true)).rejects.toThrow()
  expect((await inbox.serveShare('pc', { ...visit, sessionId: 'other' })).batches).toEqual([])
  const pending = (await inbox.refreshInbox('foreground')).batches[0]
  expect(pending).toMatchObject({ items: batch.items, note: 'caption' })
  await inbox.choose(pending, a, () => true)
  const { open } = stagedChat()
  const draft = await open()
  expect(draft.files).toEqual([key])
  expect(await open()).toEqual(draft)
})

it('restores an unpaired two-image share after repeated interruptions and imports only on explicit selection', async () => {
  const { selectionKey, selectedTarget } = await import('./share-directory')
  const second = key.replace(/^./, 'b')
  const items = [key, second].map((key, i) => ({
    key,
    name: `${i}.png`,
    size: 1,
    mime: 'image/png'
  }))
  const target = { ...visit, hostId: 'pc', computer: 'PC', used: 1 }
  const old = { ...target, hostId: 'removed' }
  data.set(`${id}/${second}`, 'y')
  data.set(
    id,
    JSON.stringify({
      id,
      created: 1000,
      items,
      note: 'caption',
      target: old,
      intent: { hostId: old.hostId, key: selectionKey(old) },
      presentation: 'shown'
    })
  )
  for (const day of [0, 1, 6]) {
    vi.setSystemTime(1000 + day * 86400000)
    vi.resetModules()
    const inbox = await import('./inbox')
    await inbox.refreshInbox('cleanup')
    const batches = (await inbox.refreshInbox('foreground')).batches
    expect(batches).toHaveLength(1)
    expect(batches[0]).toMatchObject({ reselect: true, items, note: 'caption', created: 1000 })
    expect(batches[0].intent).toBeUndefined()
    expect(batches[0].target).toBeUndefined()
    expect(selectedTarget([target], batches[0].reselect ? '' : undefined)).toBeUndefined()
    expect((await inbox.serveShare('pc', visit)).batches).toEqual([])
    expect((await inbox.refreshInbox('arrival')).batches).toEqual([])
    expect((await inbox.refreshInbox('foreground')).batches).toEqual([])
  }
  vi.resetModules()
  const inbox = await import('./inbox')
  const [pending] = (await inbox.refreshInbox('foreground')).batches
  const choice = { ...pending, intent: { hostId: 'pc', key: selectionKey(target) } }
  await inbox.stageChoice(choice)
  await inbox.choose(choice, target, () => true)
  const { open } = stagedChat()
  const expected = { text: 'my own words\ncaption', files: [key, second], stored: [id] }
  expect(await open()).toEqual(expected)
  await inbox.serveShare('pc', { ...visit, action: 'opened', id })
  vi.resetModules()
  expect(await open()).toEqual(expected)
  hosts.shown = hosts.kept = [{ id: 'third', name: 'PC' }]
  expect((await (await import('./inbox')).refreshInbox('foreground')).batches).toEqual([])
})

it('does not revive a cancelled reselection or extend its deadline on restart', async () => {
  const day = 86400000
  const batch = {
    id,
    created: 1000,
    items: [{ text: 'pending' }],
    presentation: 'shown',
    reselect: true
  }
  for (const cancel of [true, false]) {
    vi.resetModules()
    data.set(id, JSON.stringify(batch))
    vi.setSystemTime(1000 + 7 * day - 1)
    const inbox = await import('./inbox')
    expect((await inbox.refreshInbox('foreground')).batches).toHaveLength(1)
    if (cancel) {
      await inbox.dismissShare(id)
    } else {
      vi.advanceTimersByTime(1)
    }
    vi.resetModules()
    expect((await (await import('./inbox')).refreshInbox('foreground')).batches).toEqual([])
    expect(data.has(id)).toBe(false)
  }
})

it('cancels a failed Bot reselection before a late import can claim it, but preserves an interrupted one', async () => {
  const { triage } = await import('../bots/send-to-bot/task-bot.test-fixture')
  const { selectionKey } = await import('./share-directory')
  const target = { ...visit, hostId: 'pc', computer: 'PC', used: 1, bot: triage, home: true }
  const inbox = await import('./inbox')
  const batch = {
    ...(await inbox.refreshInbox('foreground')).batches[0],
    intent: { hostId: 'pc', key: selectionKey(target) },
    note: 'caption',
    reselect: true
  }
  await inbox.stageChoice(batch)
  vi.resetModules()
  const restored = await import('./inbox')
  expect((await restored.refreshInbox('foreground')).batches).toMatchObject([
    { id, items: batch.items, note: 'caption', reselect: true }
  ])
  await restored.stageChoice(batch)
  await expect(restored.choose(batch, target, () => false)).rejects.toThrow()
  const cancelled = restored.dismissShare(id)
  await expect(restored.choose(batch, target, () => true)).rejects.toThrow()
  await cancelled
  await expect(restored.bindHomeSession(batch, target)).rejects.toThrow()
  vi.resetModules()
  const restarted = await import('./inbox')
  expect((await restarted.refreshInbox('foreground')).batches).toEqual([])
  expect((await restarted.serveShare('pc', visit)).batches).toEqual([])
  expect(data.has(id)).toBe(false)
})

it('keeps a committed share when dismissal queues behind its import', async () => {
  const { selectionKey } = await import('./share-directory')
  const inbox = await import('./inbox')
  const target = { ...visit, hostId: 'pc', computer: 'PC', used: 1 }
  const batch = {
    ...(await inbox.refreshInbox('foreground')).batches[0],
    intent: { hostId: 'pc', key: selectionKey(target) },
    reselect: true
  }
  await inbox.stageChoice(batch)
  await Promise.all([inbox.choose(batch, target, () => true), inbox.dismissShare(id)])
  expect((await inbox.serveShare('pc', visit)).batches).toMatchObject([{ id, items: batch.items }])
})
