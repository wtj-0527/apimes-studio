import { isTextBlock, type NativeChatBlock } from '../../native-chat-types'
import { sliceAtCodeUnitLimit } from '../../../text/surrogate-safe-text-slice'
import { botChatFilePath } from '../../attachments/native-chat-text-attachment-references'
import { chatFileBaseName } from '../../attachments/chat-file-name'

export function nativeChatProseToMarkdown(blocks: NativeChatBlock[], maxLength = Infinity): string {
  const parts: string[] = []
  let length = 0
  for (const block of blocks) {
    if (length >= maxLength) {
      break
    }
    if (!isTextBlock(block) || block.text.length === 0) {
      continue
    }
    if (parts.length > 0) {
      const separator = '\n\n'.slice(0, maxLength - length)
      parts.push(separator)
      length += separator.length
    }
    // A file a bot sent reads, copies and previews by its name, not the store path behind its card.
    const filePath = botChatFilePath(block)
    const text = filePath ? chatFileBaseName(filePath) : block.text
    const part = sliceAtCodeUnitLimit(text, maxLength - length)
    parts.push(part)
    length += part.length
    if (part.length < text.length) {
      break
    }
  }
  return parts.join('')
}
