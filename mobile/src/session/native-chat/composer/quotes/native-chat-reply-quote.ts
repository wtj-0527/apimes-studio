import { createContext, useContext, useEffect, useLayoutEffect, useRef } from 'react'

/** Carries "Reply with quote" from a message's actions to the chat's composer. */
export type NativeChatReplyQuoteChannel = {
  /** Quotes the text in the composer and focuses it; false when no composer takes it. */
  quote: (text: string) => boolean
  register: (handler: (text: string) => void) => () => void
}

export function createNativeChatReplyQuoteChannel(): NativeChatReplyQuoteChannel {
  let current: ((text: string) => void) | null = null
  return {
    quote: (text) => {
      if (!current || text.trim() === '') {
        return false
      }
      current(text)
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
  handler: (text: string) => void
): void {
  const channel = useNativeChatReplyQuote()
  const latest = useRef(handler)
  useLayoutEffect(() => {
    latest.current = handler
  })
  useEffect(
    () => (channel && active ? channel.register((text) => latest.current(text)) : undefined),
    [channel, active]
  )
}
