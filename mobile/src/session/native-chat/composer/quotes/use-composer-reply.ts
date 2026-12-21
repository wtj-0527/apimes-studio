import { isReplyTarget } from '../../../../../../src/shared/native-chat/reply-target'
import { useState, type RefObject } from 'react'
import type { TextInputInstance } from 'react-native'
import { formatNativeChatQuote } from '../../../../../../src/shared/native-chat/input/quotes/native-chat-quote-selection'
import {
  useNativeChatReplyQuote,
  useNativeChatReplyQuoteTarget,
  type ReplyQuote
} from './native-chat-reply-quote'
import type { MobileNativeChatHiddenCharacters } from '../hidden-characters/use-mobile-native-chat-hidden-characters'
import type { MobileNativeChatComposerProps } from '../mobile-native-chat-composer-props'
import type { MobileNativeChatSendIntent } from '../delivery/mobile-native-chat-send'

export function useComposerReply(
  sendSurfaceId: string,
  draftScopeKey: string | null | undefined,
  editSession: object | undefined,
  hidden: MobileNativeChatHiddenCharacters,
  fieldRef: RefObject<TextInputInstance | null>
) {
  const sessionId = useNativeChatReplyQuote()?.sessionId
  const scope = JSON.stringify([sendSurfaceId, draftScopeKey, sessionId])
  const [selected, setSelected] = useState<(ReplyQuote & { scope: string }) | null>(null)
  const reply = !editSession && selected?.scope === scope ? selected : null
  useNativeChatReplyQuoteTarget(!editSession, (quote) => {
    const text = hidden.stripEdit('', quote.text)
    if (text.trim()) {
      setSelected({ ...quote, text, scope })
    }
    fieldRef.current?.focus()
  })
  return reply
    ? {
        ...reply,
        cancel: () => setSelected(null),
        async send(
          onSend: MobileNativeChatComposerProps['onSend'],
          value: string,
          intent?: MobileNativeChatSendIntent
        ) {
          const accepted = await onSend(formatNativeChatQuote(reply.text) + value, {
            ...intent,
            message: true,
            replyDraft: value,
            ...(isReplyTarget(reply.id) ? { replyToMessageId: reply.id } : {})
          })
          if (accepted) {
            setSelected((current) => (current === reply ? null : current))
          }
          return accepted
        }
      }
    : null
}
