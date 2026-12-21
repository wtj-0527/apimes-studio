import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'

export function splitReplyQuote(message: NativeChatMessage) {
  const id = message.replyToMessageId
  const first = message.blocks[0]
  if (
    !id ||
    message.role !== 'user' ||
    message.drawnMarkdown !== undefined ||
    first?.type !== 'text'
  ) {
    return null
  }
  const end = first.text.indexOf('\n\n')
  const lines = first.text.slice(0, end).split('\n')
  if (
    end === -1 ||
    !lines[0]?.startsWith('> ') ||
    !lines.every((line) => line === '>' || line.startsWith('> '))
  ) {
    return null
  }
  return {
    id,
    preview: lines[0].slice(2),
    blocks: [{ ...first, text: first.text.slice(end + 2) }, ...message.blocks.slice(1)]
  }
}
