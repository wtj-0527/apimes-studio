import { splitReplyQuote } from '../../composer/quotes/split-reply-quote'
import { MobileBotItemReplyQuote } from '../../../../bots/items/MobileBotItemReplyQuote'
import { ReplyJumpContext } from '../../composer/quotes/native-chat-reply-quote'
import { useContext } from 'react'
import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'
import { useMobileNativeChatFullMessage } from '../message-content/MobileNativeChatFullContent'
export function useReplyContent(row: NativeChatMessage, fontScale: number) {
  const { shown: message, showFull, recovery } = useMobileNativeChatFullMessage(row, fontScale)
  const jumpToReply = useContext(ReplyJumpContext)
  const reply = jumpToReply ? splitReplyQuote(message) : null
  const displayBlocks = reply?.blocks ?? message.blocks
  return {
    message,
    showFull,
    recovery,
    displayBlocks,
    quote:
      reply && jumpToReply ? (
        <MobileBotItemReplyQuote
          text={reply.preview}
          onShowQuestion={() => jumpToReply(reply.id)}
        />
      ) : null
  }
}
