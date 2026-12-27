import { useCallback, useContext, useState, type ReactNode } from 'react'
import { routeNativeChatHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import { isChatAttachmentStorePath } from '../../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import { NativeChatAttachmentPreview } from '../../media/files/NativeChatAttachmentPreview'
import { NativeChatMarkdownImageOwnerContext } from '../../media/images/native-chat-markdown-image-owner'
import { useNativeChatVisualOwner } from '../../../../lib/agent-session/tab-identity/native-chat-visual-owner'
import {
  NativeChatFileOpenContext,
  NativeChatLinkClickContext
} from './native-chat-link-click-context'
import type { NativeChatLinkActions } from './use-native-chat-link-actions'

/** A chat session's link handlers: link clicks honor link settings, explicit open buttons do not. */
export function NativeChatLinkProviders({
  links,
  children
}: {
  links: Pick<NativeChatLinkActions, 'onLinkClick' | 'openFile'>
  children: ReactNode
}): React.JSX.Element {
  return (
    <ChatLinkClicks value={links.onLinkClick}>
      <NativeChatFileOpenContext value={links.openFile}>{children}</NativeChatFileOpenContext>
    </ChatLinkClicks>
  )
}

export function ChatLinkClicks({
  value,
  children
}: {
  value: NativeChatLinkActions['onLinkClick']
  children: ReactNode
}) {
  const image = useContext(NativeChatMarkdownImageOwnerContext)
  const visual = useNativeChatVisualOwner()
  const target = image?.attachmentTarget ?? visual?.target ?? image?.runtimeContext?.target
  const environmentId = target?.kind === 'environment' ? target.environmentId : null
  const [selection, setSelection] = useState<{ environmentId: string; path: string } | null>(null)
  const click = useCallback<NonNullable<typeof value>>(
    (event, href) => {
      const route = routeNativeChatHref(href)
      if (environmentId && route.kind === 'file' && isChatAttachmentStorePath(route.pathText)) {
        event.preventDefault()
        event.stopPropagation()
        setSelection({ environmentId, path: route.pathText })
        return
      }
      value?.(event, href)
    },
    [environmentId, value]
  )
  if (selection && (selection.environmentId !== environmentId || image?.isVisible === false)) {
    setSelection(null)
  }
  return (
    <NativeChatLinkClickContext value={environmentId ? click : value}>
      {children}
      {selection &&
        selection.environmentId === environmentId &&
        target &&
        image?.isVisible !== false && (
          <NativeChatAttachmentPreview
            key={selection.path}
            path={selection.path}
            target={target}
            onClose={() => setSelection(null)}
          />
        )}
    </NativeChatLinkClickContext>
  )
}
