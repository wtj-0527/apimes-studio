import { boundNativeChatWindow } from '../../../../../src/shared/native-chat/transcript/streaming/native-chat-merge'
import type { NativeChatMessage } from '../../../../../src/shared/native-chat/native-chat-types'
import type { NativeChatTranscriptPage } from '../../../../../src/shared/native-chat/transcript/streaming/native-chat-transcript-frames'
import { OLDER_PAGE_ROWS } from '../transcript/ingestion/use-mobile-older-page-loader'
import type { MobileNativeChatCachedTranscript } from '../transcript/persistence/mobile-native-chat-transcript-cache'

export const INITIAL_LIMIT = 40
export const MAX_MESSAGES = 2000
export const PAGE = 60

type PageWindow = {
  firstId: string | undefined
  beforeOffset: number | null
  nextLimit: number
  pageLimit: number
}

/** The next older page; `rows` below a normal page means the last one failed. */
export function nextPageWindow(
  limit: number,
  live: NativeChatMessage[],
  cursor: number | null,
  copy: MobileNativeChatCachedTranscript | undefined,
  rows: number
): PageWindow | 'failed' | null {
  const initial = copy?.messages ?? live
  const firstId = initial[0]?.id
  const beforeOffset = copy ? (copy.beforeOffset ?? null) : cursor
  // A replacement and stream end can land together before the cache publishes the new window.
  if (live.length && (live[0]?.id !== firstId || cursor !== beforeOffset)) {
    return 'failed'
  }
  // Only cursorless reads need to grow the previous request. Cursor pages fill the space left now.
  const held = beforeOffset === null ? Math.max(limit, initial.length) : initial.length
  const nextLimit = Math.min(held + (rows < OLDER_PAGE_ROWS ? rows : PAGE), MAX_MESSAGES)
  return nextLimit > held ? { nextLimit, pageLimit: nextLimit - held, firstId, beforeOffset } : null
}

type ReadSessionPage = Pick<NativeChatTranscriptPage, 'messages'> &
  Partial<Pick<NativeChatTranscriptPage, 'hasMore' | 'beforeOffset'>>

export function extendPage(
  current: NativeChatMessage[],
  payload: unknown,
  page: PageWindow,
  unconfirmed: boolean
): MobileNativeChatCachedTranscript | null {
  if (
    payload === null ||
    typeof payload !== 'object' ||
    'error' in payload ||
    !('messages' in payload) ||
    !Array.isArray(payload.messages)
  ) {
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the forwarded page has rows and the legacy error variant was excluded.
  const result = payload as ReadSessionPage
  const { nextLimit, pageLimit, beforeOffset } = page
  let messages: NativeChatMessage[]
  let cursor: number | null = null
  let hasMore = result.messages.length >= nextLimit
  if (beforeOffset !== null && result.beforeOffset != null) {
    if (result.beforeOffset === beforeOffset && (result.messages.length || result.hasMore)) {
      return null
    }
    if (unconfirmed) {
      // A saved byte offset can point inside a rewritten transcript.
      const incoming = new Set(result.messages.map((message) => message.id))
      if (current.some((message) => incoming.has(message.id))) {
        return null
      }
    }
    messages = [...result.messages, ...current]
    cursor = result.beforeOffset
    hasMore = result.hasMore ?? result.messages.length >= pageLimit
  } else if (unconfirmed) {
    // Keep the saved rows wherever a growing tail overlaps, even if newer output has arrived.
    const start = result.messages.findIndex((message) => message.id === current[0]?.id)
    if (
      start === -1 ||
      current.some(
        (message, i) =>
          i + start < result.messages.length && result.messages[i + start]?.id !== message.id
      )
    ) {
      return null
    }
    messages = [...result.messages.slice(0, start), ...current]
  } else {
    const after = current.findIndex((message) => message.id === result.messages.at(-1)?.id)
    messages = after === -1 ? result.messages : [...result.messages, ...current.slice(after + 1)]
  }
  // Appends during the read may have filled part of the requested window.
  const rows = boundNativeChatWindow(messages, MAX_MESSAGES)
  return {
    messages: rows,
    beforeOffset: rows === messages ? cursor : null,
    hasMore
  }
}
