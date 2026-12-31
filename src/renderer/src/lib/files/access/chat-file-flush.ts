// Unsaved edits of a chat's files go up before its message does, so its agent reads what the person sees.
import { chatMentionsFile } from '#shared/chat-files/chat-file-mentions'
import { BoundedMap } from '#shared/collections/bounded-map'

type Flush = (inChat: (path: string) => boolean) => Promise<void>

let flush: Flush | null = null
/** The messages of the chats last shown, which say whose file each one is. */
const chats = new BoundedMap<string, readonly unknown[]>({ maxEntries: 8 })

export function registerChatFileFlush(run: Flush): () => void {
  flush = run
  return () => {
    if (flush === run) {
      flush = null
    }
  }
}

/** Kept after the chat is left, for a message still on its way out. */
export function noteChatFilesOf(sessionId: string, messages: readonly unknown[]): void {
  chats.set(sessionId, messages)
}

/** Waits for this chat's files only, and never long: a message is sent even when they can't be. */
export async function saveChatFilesBeforeSending(sessionId: string, maxMs = 2_000): Promise<void> {
  const messages = chats.peek(sessionId)
  if (!flush || !messages) {
    return
  }
  let timer = 0
  await Promise.race([
    flush((path) => chatMentionsFile(messages, path)).catch(() => {}),
    new Promise<void>((resolve) => {
      timer = window.setTimeout(resolve, maxMs)
    })
  ])
  window.clearTimeout(timer)
}
