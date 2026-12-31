import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChatFileSaveResult } from '../../../../src/shared/chat-files/chat-file-edit'
import { getWrittenContentDiskSignature } from '../../../../src/shared/file-write/disk-baseline-signature'
import { mobileChatFileSaveLabel } from './mobile-chat-file-save-label'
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

it('says saved only once the text on the screen is in the chat', async () => {
  const { phone, editing } = open()
  const label = (): string | null =>
    mobileChatFileSaveLabel(editing.read(), {
      t: (_key, text) => text,
      locale: 'en',
      viewer: null,
      agentName: undefined
    })
  let answer = (): void => {}
  phone.answer = () =>
    new Promise((resolve) => {
      answer = () => resolve({ status: 'saved', revision: phone.asked.length })
    })
  editing.edit('A\n')
  await vi.advanceTimersByTimeAsync(1_000)
  editing.edit('B\n')
  answer()
  await vi.advanceTimersByTimeAsync(0)
  expect(label()).toBe('Saving…')
  expect(phone.draft?.content).toBe('B\n')
  await vi.advanceTimersByTimeAsync(1_000)
  expect(phone.asked.map(({ content }) => content)).toEqual(['A\n', 'B\n'])
  expect(label()).toBe('Saving…')
  answer()
  await vi.advanceTimersByTimeAsync(0)
  expect(label()).toBe('Saved')
  expect(phone.draft).toBeNull()
})

it('puts the old text back when it was typed again while a newer one was on its way', async () => {
  const { phone, editing } = open()
  // The chat took “two”, but the answer never came.
  phone.answer = async () => {
    phone.online = false
    throw new Error('connection lost')
  }
  editing.edit('two\n')
  await vi.advanceTimersByTimeAsync(1_000)
  editing.edit('one\n')
  expect(editing.read()).toMatchObject({ text: 'one\n', unsaved: true })
  expect(phone.draft?.content).toBe('one\n')

  const restarted: Asked[] = []
  const later = createMobileChatFileEditing({
    hostText: 'two\n',
    draft: phone.draft,
    connected: () => true,
    keepDraft: () => {},
    onSaved: () => {},
    save: async (request) => {
      restarted.push(request)
      return { status: 'saved', revision: 3 }
    }
  })
  await later.flush()
  expect(restarted).toEqual([{ content: 'one\n', base: signed('two\n') }])

  phone.online = true
  phone.answer = async () => ({ status: 'saved', revision: phone.asked.length })
  await editing.flush()
  expect(phone.asked.map(({ content }) => content)).toEqual(['two\n', 'two\n', 'one\n'])
  expect(phone.asked[2]!.base).toBe(signed('two\n'))
  expect(editing.read()).toMatchObject({ text: 'one\n', unsaved: false })
})
