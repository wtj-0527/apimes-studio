import { useContext, type MouseEvent } from 'react'
import { isTerminalLinkActionActivation } from '@/components/terminal-pane/links/gestures/terminal-link-activation'
import { createNativeChatFileHref } from '../../../../../shared/native-chat/file-access/native-chat-href-routing'
import {
  useNativeChatLinkActionRequest,
  useNativeChatLinkClick
} from '../../native-chat/links/actions/native-chat-link-click-context'
import { useBotItemLinkOpened } from './links/bot-item-link-opened'
import { prefersAttachmentPreview } from '../../native-chat/media/text/native-chat-attachment-click'
import { NativeChatAttachmentOpener } from '../../native-chat/media/text/NativeChatTextAttachments'
import { isChatAttachmentStorePath } from '../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import { handleBotItemFileLinkClick, type BotItemFileContext } from './opening/bot-item-file-open'

export function useOpenBotItemFile(
  fileContext: BotItemFileContext | undefined
): (path: string, event: MouseEvent<HTMLElement>) => void {
  const opener = useContext(NativeChatAttachmentOpener)
  const linkActionHost = useNativeChatLinkActionRequest()
  const onLinkOpened = useBotItemLinkOpened()
  const onLinkClick = useNativeChatLinkClick()
  return (path, event) => {
    if (
      isTerminalLinkActionActivation(event) &&
      isChatAttachmentStorePath(path) &&
      prefersAttachmentPreview(path) &&
      opener?.canOpen(path)
    ) {
      event.preventDefault()
      opener.open(path)
      return
    }
    const remote = !fileContext || fileContext.runtimeContext.target.kind === 'environment'
    if (remote && onLinkClick && isChatAttachmentStorePath(path)) {
      onLinkClick(event, createNativeChatFileHref(path, 'literal'))
      return
    }
    if (fileContext && handleBotItemFileLinkClick(path, fileContext, event, linkActionHost)) {
      onLinkOpened?.()
    }
  }
}
