import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChatFileSaveResult } from '../../../../src/shared/chat-files/chat-file-edit'
import { getWrittenContentDiskSignature } from '../../../../src/shared/file-write/disk-baseline-signature'
import { createMobileChatFileEditing, type MobileChatFileDraft } from './mobile-chat-file-editing'

type Asked = { content: string; base?: string; overwrite?: boolean; aside?: boolean }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function open(draft: MobileChatFileDraft | null = null) {
  const asked: Asked[] = []
  const phone = {
    asked,
    online: true,
    draft,
    answer: async (_request: Asked): Promise<ChatFileSaveResult> => ({
      status: 'saved',
      revision: asked.length
    })
  }
  const editing = createMobileChatFileEditing({
    hostText: 'one\n',
    draft,
    connected: () => phone.online,
    keepDraft: (kept) => {
      phone.draft = kept
    },
    onSaved: () => {},
    save: (request) => {
      asked.push(request)
      return phone.answer(request)
    }
  })
  return { phone, editing }
}

const signed = getWrittenContentDiskSignature
const theirs = { status: 'conflict', revision: 4, by: { by: 'host' } } as const

it('sends words typed during a merged save from the text it sent, not over the merge', async () => {
  const { phone, editing } = open()
  phone.answer = async () => {
    if (phone.asked.length === 1) {
      editing.edit('one\nmine\nmore\n')
    }
    return {
      status: 'saved',
      revision: 2,
      merged: { content: 'theirs\none\nmine\n', by: { by: 'host' } }
    }
  }
  editing.edit('one\nmine\n')
  await vi.advanceTimersByTimeAsync(1_000)
  expect(editing.read().text).toBe('one\nmine\nmore\n')
  expect(phone.draft?.content).toBe('one\nmine\nmore\n')
  await vi.advanceTimersByTimeAsync(1_000)
  expect(phone.asked[1]).toEqual({ content: 'one\nmine\nmore\n', base: signed('one\nmine\n') })
  expect(editing.read()).toMatchObject({ text: 'theirs\none\nmine\n', unsaved: false })
})

it('keeps edits made offline, across a restart, and sends them from the version they started from', async () => {
  const { phone, editing } = open()
  phone.online = false
  editing.edit('mine\n')
  await vi.advanceTimersByTimeAsync(1_000)
  expect(phone.asked).toEqual([])
  expect(editing.read()).toMatchObject({ status: { state: 'offline' }, unsaved: true })
  const later = open(phone.draft)
  expect(later.editing.read().text).toBe('mine\n')
  await later.editing.flush()
  expect(later.phone.asked).toEqual([{ content: 'mine\n', base: signed('one\n') }])
  expect(later.phone.draft).toBeNull()
})

it('takes the latest only once its own text is kept, and never drops words typed meanwhile', async () => {
  const { phone, editing } = open()
  phone.answer = async () => theirs
  editing.edit('mine\n')
  await editing.flush()
  editing.edit('mine 2\n')
  await vi.advanceTimersByTimeAsync(5_000)
  expect(phone.asked).toHaveLength(1)

  phone.answer = async () => {
    throw new Error('ENOSPC')
  }
  expect(await editing.takeLatest(async () => 'theirs\n')).toBe('failed')
  expect(editing.read().text).toBe('mine 2\n')

  phone.answer = async () => ({ status: 'saved', revision: 5 })
  const typing = editing.takeLatest(async () => {
    editing.edit('mine 3\n')
    return 'theirs\n'
  })
  expect(await typing).toBe('kept')
  expect(editing.read().text).toBe('mine 3\n')

  expect(await editing.takeLatest(async () => 'theirs\n')).toBe('taken')
  expect(phone.asked.at(-1)).toEqual({ content: 'mine 3\n', aside: true })
  expect(editing.read()).toMatchObject({ text: 'theirs\n', unsaved: false })
  expect(phone.draft).toBeNull()
})
