import { expect, it } from 'vitest'
import {
  decodePublishedBatch,
  appendBatch,
  incomingDraft,
  needsNewerSharePage,
  retainedBatch,
  validateItems,
  sameChat,
  type Batch
} from './model'
const target = {
  hostId: 'one',
  computer: 'Lab',
  title: 'Draft',
  sessionId: 'chat',
  worktreeId: 'root',
  used: 1
}
const batch: Batch = {
  id: 'batch',
  created: 0,
  target,
  items: [{ text: 'share' }, { text: 'bad', error: 'read' }],
  note: 'note'
}
it('appends once without replacing text, even across an offline restart', () => {
  const result = appendBatch('before', [], batch)
  expect(result.text).toBe('before\nshare\nnote')
  expect(appendBatch(result.text, JSON.parse(JSON.stringify(result.applied)), batch)).toEqual(
    result
  )
  expect(retainedBatch(batch, new Set(['one']), 999999999)).toEqual(batch)
})
it('unpairing requires a new selection and restarts expiry only for unclaimed drafts', () => {
  const reset = retainedBatch(batch, new Set(), 100)!
  expect(retainedBatch({ ...batch, opened: true }, new Set(), 100)).toBeNull()
  const waiting = { ...batch, target: undefined, intent: { hostId: 'one', key: 'a'.repeat(64) } }
  const deadline = 7 * 86400000
  const pending = retainedBatch(waiting, new Set(), deadline - 1)!
  expect(pending).toMatchObject({ created: 0, reselect: true })
  expect(retainedBatch(pending, new Set(), deadline)).toBeNull()
  expect(retainedBatch(waiting, new Set(), deadline)).toBeNull()
  expect(
    retainedBatch({ ...waiting, intent: undefined, presentation: 'shown' }, new Set(), 86400000)
  ).toBeNull()
  expect(reset.target).toBeUndefined()
  expect(reset.opened).toBe(false)
  expect(retainedBatch(reset, new Set(), 7 * 86400000 + 99)).toEqual(reset)
  expect(retainedBatch(reset, new Set(), 7 * 86400000 + 100)).toBeNull()
  expect(sameChat(target, { ...target, executionHost: 'other' })).toBe(false)
})
it('rejects individual items without consuming the remaining decimal byte budget', () => {
  const file = (size: number, name = 'a.zip') => ({ key: 'key', name, size })
  expect(
    validateItems([
      file(200000001),
      file(200000000),
      file(1, '../a.apk'),
      file(56000000),
      file(1)
    ]).map((i) => i.error)
  ).toEqual(['size', undefined, 'type', undefined, 'total'])
  expect(validateItems([file(19000000, 'x.jpg')])[0].error).toBe('images')
  expect(validateItems([file(1, 'x.png')], 20)[0].error).toBe('images')
  expect(validateItems(Array(21).fill(file(1)))[20].error).toBe('count')
})

it('only exposes complete manifests from the matching batch directory', () => {
  const id = 'd54046af-db2d-46dd-805f-e162c662f88a'
  const raw = JSON.stringify({ ...batch, id })
  expect(decodePublishedBatch(id, null)).toBeNull()
  expect(decodePublishedBatch(id, raw.slice(0, -1))).toBeNull()
  expect(decodePublishedBatch('another', raw)).toBeNull()
  expect(decodePublishedBatch(id, raw)?.items).toEqual(batch.items)
})

it('accepts arbitrary regular files without treating package MIME types as executable actions', () => {
  for (const name of ['a.m4a', 'a.mp4', 'a.log', 'a.ts', 'README', '测试包.apk', 'a.exe']) {
    const item = {
      name,
      key: 'key',
      size: 1,
      mime: name.endsWith('.apk')
        ? 'application/vnd.android.package-archive'
        : 'application/octet-stream'
    }
    expect(validateItems([item])).toEqual([item])
  }
  expect(
    validateItems([{ name: 'folder', key: 'key', size: 0, mime: 'inode/directory' }])[0].error
  ).toBe('type')
})

it('keeps rejected chips independent of once-only text when the chat page updates', () => {
  const audio = { key: 'audio', name: 'voice.m4a', size: 10 }
  const pdf = { key: 'pdf', name: 'file.pdf', size: 8 }
  const rejected = { ...audio, error: 'type' as const }
  const arrival = { ...batch, items: [audio], note: 'caption' }
  expect(needsNewerSharePage('0.0.5-nightly.331', [audio])).toBe(true)
  expect(needsNewerSharePage('0.0.5-nightly.332', [audio])).toBe(false)
  expect(needsNewerSharePage(undefined, [audio])).toBe(false)
  const before = incomingDraft('', [], arrival, [rejected])!
  expect(before).toEqual({ text: 'caption', applied: ['batch'], files: [rejected] })
  const restored = incomingDraft(before.text, before.applied, arrival, [audio])!
  expect(restored).toEqual({ text: 'caption', applied: ['batch'], files: [audio] })
  expect(incomingDraft(restored.text, restored.applied, arrival, [audio])).toEqual(restored)
  expect(incomingDraft('', [], arrival, [rejected, pdf, { text: 'words' }])).toEqual({
    text: 'words\ncaption',
    applied: ['batch'],
    files: [rejected, pdf]
  })
  expect(incomingDraft('', [], arrival, [])).toEqual({
    text: 'caption',
    applied: ['batch'],
    files: []
  })
})
