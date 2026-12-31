import { chatFileEditLine } from '#shared/native-chat/chat-files/chat-file-words'
import type { ChatFileEdit } from '#shared/chat-files/chat-file-edit'
import { useChatFileWords } from './chat-file-edits'

/** The chat's quiet line saying who changed one of its files. */
export function ChatFileEditLine({ edit }: { edit: ChatFileEdit }): React.JSX.Element {
  const line = chatFileEditLine(edit, useChatFileWords())
  return (
    <p className="px-4 text-center text-xs wrap-break-word text-chat-foreground-faint">{line}</p>
  )
}
