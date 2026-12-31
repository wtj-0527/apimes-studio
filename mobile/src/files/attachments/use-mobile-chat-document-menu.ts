import { useState } from 'react'
import { Copy } from '../../components/icons/app-icons'
import type { ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useMobileCopyFeedback } from '../../platform/clipboard/use-mobile-copy-feedback'
import { triggerError } from '../../platform/haptics/haptics'
import { useMobileChatFileCard } from '../../session/native-chat/transcript/message-content/use-mobile-chat-file-card'
import { exceedsAttachmentClipboardFrame } from './MobileChatAttachmentPreview'

/** The ⋯ menu of an open chat document; `copyable` is null until its whole text is here. */
export function useMobileChatDocumentMenu({
  path,
  copyable,
  leave,
  showToast
}: {
  path: string
  copyable: string | null
  leave: () => Promise<unknown>
  showToast: (message: string) => void
}) {
  const t = useMobileTranslation()
  const { copyText, copiedText, copiedLabel, copyAnnouncement } = useMobileCopyFeedback()
  const file = useMobileChatFileCard(path)
  const [asked, setAsked] = useState(false)
  const copy = (text: string): void => {
    if (exceedsAttachmentClipboardFrame(text)) {
      triggerError()
      showToast(
        t(
          'chat.textAttachmentPreview.copyFrame',
          'Full Copy for this attachment needs the upcoming phone update.'
        )
      )
      return
    }
    void copyText(text, () => {
      triggerError()
      showToast(t('components.sourceCopyButton.couldNotCopy', "Couldn't copy"))
    })
  }
  const actions: ActionSheetAction[] = file.actions.map((action) => ({
    ...action,
    onPress: () => {
      setAsked(true)
      // What was just written belongs in the copy too.
      void leave().then(action.onPress)
    }
  }))
  if (copyable !== null) {
    actions.unshift({
      id: 'copy',
      label: t('common.copy', 'Copy'),
      icon: Copy,
      onPress: () => copy(copyable)
    })
  }
  return {
    controls: { ...file, actions },
    asked,
    copied: copyable !== null && copiedText === copyable,
    copiedLabel,
    copyAnnouncement
  }
}
