import { useEffect, useId, useLayoutEffect } from 'react'
import type { NativeChatMessage } from '../../../../src/shared/native-chat/native-chat-types'
import type { ChatFileSource } from '../../mobile-web-shell/bridge/native-capabilities/bridge-file-share-verb'

// The chats on the page's stack, newest last. A file's preview opens over its chat, which stays here.
const openChats = new Map<
  string,
  { place: ChatFileSource | undefined; rows: readonly NativeChatMessage[] | null }
>()

/** Lets a download started from this chat, or from a preview over it, say where its file is. Null
 *  rows are a room's, which can't be opened at one of its messages. */
export function useChatFileSource(
  place: ChatFileSource | undefined,
  rows: readonly NativeChatMessage[] | null
): void {
  const key = useId()
  useLayoutEffect(() => {
    openChats.set(key, { place, rows })
  })
  useEffect(() => () => void openChats.delete(key), [key])
}

/** The chat, and the message in it, a stored file is in; undefined for a file no open chat shows. */
export function chatFileSource(path: string): ChatFileSource | undefined {
  // Each stored file has a folder of its own, whose id reads the same however a message quotes the path.
  const id = path.split(/[\\/]/).at(-2)
  const chats = [...openChats.values()].toReversed()
  for (const { place, rows } of chats) {
    const row = id && rows?.findLast(({ blocks }) => JSON.stringify(blocks).includes(id))
    if (place && row) {
      return { ...place, itemId: row.id }
    }
  }
  return chats[0]?.rows ? undefined : chats[0]?.place
}
