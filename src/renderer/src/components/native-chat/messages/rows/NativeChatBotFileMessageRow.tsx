import { BotFileCard } from '../../media/files/BotFileCard'
import { NativeChatImageAttachments } from '../../media/images/NativeChatImageAttachments'
import { NativeChatPacedMarkdown } from '../../markdown/NativeChatPacedMarkdown'
import { NativeChatCodeBlock } from '../../markdown/code/NativeChatCodeBlock'
import { NATIVE_CHAT_QUOTE_SOURCE_PROPS } from '../../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import { botChatFilePath } from '../../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import { isAgentInlineImagePath } from '../../../../../../shared/native-chat/input/composer/agent-inline-image-types'
import { chatFileBaseName } from '../../../../../../shared/native-chat/attachments/chat-file-name'
import type {
  NativeChatBlock,
  NativeChatMessage
} from '../../../../../../shared/native-chat/native-chat-types'
import type { RuntimeFileOperationArgs } from '../../../../runtime/files/runtime-file-client-types'

/** A bot's `reply --chat --file` message: its words as prose, its images as tiles like a user's
 *  (a card when one can't be shown, so it can still be saved), then one card per other file. */
export function NativeChatBotFileMessageRow({
  message,
  blocks,
  runtimeContext,
  rowRef
}: {
  message: NativeChatMessage
  blocks: readonly NativeChatBlock[]
  runtimeContext: RuntimeFileOperationArgs | null | undefined
  rowRef: React.RefObject<HTMLDivElement | null>
}): React.JSX.Element {
  const target = runtimeContext?.target ?? null
  const paths = blocks.flatMap((block) => botChatFilePath(block) ?? [])
  const images = paths.filter(isAgentInlineImagePath).map((path) => ({
    type: 'image-ref' as const,
    path,
    alt: chatFileBaseName(path)
  }))
  const files = paths.filter((path) => !isAgentInlineImagePath(path))
  const words = blocks
    .flatMap((block) =>
      block.type === 'text' && !botChatFilePath(block) && block.text ? [block.text] : []
    )
    .join('\n\n')
  return (
    <div
      ref={rowRef}
      data-native-chat-message-id={message.id}
      data-native-chat-message-author="agent"
      className="flex max-w-full select-text flex-col gap-2 text-sm leading-relaxed text-chat-foreground"
    >
      {words ? (
        <NativeChatPacedMarkdown
          rowKey={message.id}
          data-native-chat-find-entry={message.id}
          savedRevision={message.journalRevision}
          content={words}
          variant="document"
          className="text-sm"
          renderCodeBlock={NativeChatCodeBlock}
          linkifyFilePaths
          {...NATIVE_CHAT_QUOTE_SOURCE_PROPS}
          streaming={false}
        />
      ) : null}
      {images.length > 0 ? (
        <NativeChatImageAttachments
          className="mb-0"
          blocks={images}
          runtimeContext={runtimeContext}
          renderUnavailable={(image) =>
            image.path ? <BotFileCard path={image.path} target={target} /> : null
          }
        />
      ) : null}
      <div className="flex flex-col gap-1.5">
        {files.map((path) => (
          <BotFileCard key={path} path={path} target={target} />
        ))}
      </div>
    </div>
  )
}
