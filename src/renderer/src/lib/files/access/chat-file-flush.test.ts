import { expect, it, vi } from 'vitest'
import {
  noteChatFilesOf,
  registerChatFileFlush,
  saveChatFilesBeforeSending
} from './chat-file-flush'

const file = (digit: string): string =>
  `/data/agent-session-attachments/${digit.repeat(8)}-1111-4111-8111-111111111111/notes.md`

it('holds a message back for its own chat’s files, and never for another chat’s', async () => {
  vi.stubGlobal('window', globalThis)
  noteChatFilesOf('mine', [{ text: `Edited ${file('1')}` }])
  noteChatFilesOf('theirs', [{ text: `Edited ${file('2')}` }])
  let saved = (): void => {}
  const saving: string[] = []
  const unregister = registerChatFileFlush(async (inChat) => {
    if (inChat(file('2'))) {
      saving.push('theirs')
      await new Promise<void>((resolve) => {
        saved = resolve
      })
    }
  })
  await saveChatFilesBeforeSending('mine', 60_000)
  expect(saving).toEqual([])
  let sent = false
  const sending = saveChatFilesBeforeSending('theirs', 60_000).then(() => {
    sent = true
  })
  await Promise.resolve()
  expect(sent).toBe(false)
  saved()
  await sending
  unregister()
  vi.unstubAllGlobals()
})
