import { useContext, type ReactNode } from 'react'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { chatFileCardMenuRef } from '../files/chat-file-card-menu'
import { useChatFileCard } from '../files/use-chat-file-card'
import { NativeChatMarkdownImageOwnerContext } from './native-chat-markdown-image-owner'

/** Gives a tile of one of the chat's own images, on a right-click, what a file card's "⋯" offers. */
export function ChatImageFileMenu({
  path,
  runtimeContext,
  onOpen,
  children
}: {
  path: string
  runtimeContext: RuntimeFileOperationArgs | null | undefined
  onOpen: () => void
  children: ReactNode
}): React.JSX.Element {
  const owner = useContext(NativeChatMarkdownImageOwnerContext)
  const { menu, dialogs } = useChatFileCard({
    path,
    target: owner?.attachmentTarget ?? runtimeContext?.target ?? null,
    visible: owner?.isVisible !== false,
    showPreview: onOpen
  })
  return (
    <div className="contents" ref={chatFileCardMenuRef(menu)} data-chat-file-card="">
      {children}
      {dialogs}
    </div>
  )
}
