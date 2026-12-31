import { splitChatFileName } from '#shared/native-chat/attachments/chat-file-name'

/** A name on one line that keeps its extension when the stem doesn't fit. */
export function ChatFileName({ name }: { name: string }): React.JSX.Element {
  const { stem, extension } = splitChatFileName(name)
  return (
    <span className="flex min-w-0" title={name}>
      <span className="truncate">{stem}</span>
      <span className="shrink-0">{extension}</span>
    </span>
  )
}
