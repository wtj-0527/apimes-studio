import { useEffect } from 'react'
import { chatFileEditOf } from '../../../../../../src/shared/chat-files/chat-file-edit'
import {
  isTextBlock,
  type NativeChatMessage
} from '../../../../../../src/shared/native-chat/native-chat-types'
import { noteMobileChatFileEdits } from '../../../../files/chat-files/mobile-chat-file-edits'

const read = new WeakSet<NativeChatMessage>()

/** Tells the chat's cards, previews and saved copies which of its files the transcript says changed. */
export function useNoteMobileChatFileEdits(messages: readonly NativeChatMessage[]): void {
  useEffect(() => {
    const edits = messages.flatMap((message) => {
      if (read.has(message)) {
        return []
      }
      read.add(message)
      return message.blocks.flatMap((block) => {
        const edit = isTextBlock(block) ? chatFileEditOf(block) : null
        return edit ? [edit] : []
      })
    })
    noteMobileChatFileEdits(edits)
  }, [messages])
}
