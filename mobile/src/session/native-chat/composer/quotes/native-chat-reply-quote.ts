import { createContext, useContext, useEffect, useLayoutEffect, useRef } from 'react'

export type ReplyQuote = { id: string; author: string; text: string }
export const ReplyJumpContext = createContext<((id: string) => void) | null>(null)

/** Carries "Reply with quote" from a message's actions to the chat's composer. */
export type NativeChatReplyQuoteChannel = {
  sessionId: string | null
  /** Quotes the text in the composer and focuses it; false when no composer takes it. */
  quote: (quote: ReplyQuote) => boolean
  register: (handler: (quote: ReplyQuote) => void) => () => void
}

export function createNativeChatReplyQuoteChannel(
  sessionId: string | null = null
): NativeChatReplyQuoteChannel {
  let current: ((quote: ReplyQuote) => void) | null = null
  return {
    sessionId,
    quote: (quote) => {
      if (!current || quote.text.trim() === '') {
        return false
      }
      current(quote)
      return true
    },
    register: (handler) => {
      current = handler
      return () => {
        if (current === handler) {
          current = null
        }
      }
    }
  }
}

export const NativeChatReplyQuoteContext = createContext<NativeChatReplyQuoteChannel | null>(null)

export function useNativeChatReplyQuote(): NativeChatReplyQuoteChannel | null {
  return useContext(NativeChatReplyQuoteContext)
}

/** The chat's composer takes quoted replies while `active`; the latest handler always runs. */
export function useNativeChatReplyQuoteTarget(
  active: boolean,
  handler: (quote: ReplyQuote) => void
): void {
  const channel = useNativeChatReplyQuote()
  const latest = useRef(handler)
  useLayoutEffect(() => {
    latest.current = handler
  })
  useEffect(
    () => (channel && active ? channel.register((quote) => latest.current(quote)) : undefined),
    [channel, active]
  )
}
