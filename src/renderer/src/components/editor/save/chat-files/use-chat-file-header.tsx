import { useState } from 'react'
import { ChatFileVersionsDialog } from '@/components/native-chat/media/files/versions/ChatFileVersionsDialog'
import { chatFileTarget } from '@/lib/files/access/chat-store-file'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { ChatFileMenuItems } from './ChatFileMenuItems'
import { ChatFileSaveLabel, useSavesIntoChat } from './ChatFileSaveLabel'

/** What the header adds for a file saved into its chat; nothing for any other. */
export function useChatFileHeader(file: OpenFile): {
  intoChat: boolean
  label?: React.ReactNode
  menuItems?: React.ReactNode
  dialog?: React.ReactNode
} {
  const intoChat = useSavesIntoChat(file)
  const [versionsOf, setVersionsOf] = useState<string | null>(null)
  if (!intoChat) {
    return { intoChat }
  }
  return {
    intoChat,
    label: <ChatFileSaveLabel file={file} />,
    menuItems: <ChatFileMenuItems file={file} onShowVersions={() => setVersionsOf(file.id)} />,
    dialog:
      versionsOf === file.id ? (
        <ChatFileVersionsDialog
          path={file.filePath}
          target={chatFileTarget(file)}
          onClose={() => setVersionsOf(null)}
        />
      ) : null
  }
}
