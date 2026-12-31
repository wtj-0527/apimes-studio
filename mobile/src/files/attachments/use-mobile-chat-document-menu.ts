import { useState } from 'react'
import { Copy, Download } from '../../components/icons/app-icons'
import type { ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useMobileCopyFeedback } from '../../platform/clipboard/use-mobile-copy-feedback'
import { triggerError } from '../../platform/haptics/haptics'
import { useMobileChatFileCard } from '../../session/native-chat/transcript/message-content/use-mobile-chat-file-card'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { MobileChatFileEditing } from '../chat-files/mobile-chat-file-editing'
import { useMobileChatFileCopy } from '../chat-files/use-mobile-chat-file-copy'
import { startMobileBotFileDownload } from './mobile-bot-file-downloads'
import { exceedsAttachmentClipboardFrame } from './MobileChatAttachmentPreview'

/** The ⋯ menu of an open chat document; `copyable` is null until its whole text is here. */
export function useMobileChatDocumentMenu({
  path,
  copyable,
  editing,
  shown,
  client,
  leave,
  showToast
}: {
  path: string
  copyable: string | null
  /** This phone's edits of it, if any were made. */
  editing: MobileChatFileEditing | null
  /** The same edits as the page last drew them. */
  shown: { text: string; unsaved: boolean } | null
  client: RpcClient | null
  leave: () => Promise<unknown>
  showToast: (message: string) => void
}) {
  const t = useMobileTranslation()
  const { copyText, copiedText, copiedLabel, copyAnnouncement } = useMobileCopyFeedback()
  const file = useMobileChatFileCard(path)
  const copyFile = useMobileChatFileCopy(client, path)
  const { sharer } = copyFile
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
  const downloadShown = async (): Promise<void> => {
    await leave()
    const now = editing?.read()
    if (now?.unsaved) {
      await copyFile.download(now.text)
    } else if (sharer) {
      setAsked(true)
      startMobileBotFileDownload(sharer, path)
    }
  }
  // The chat's file lacks what is on the screen, so the one download is of the screen's text.
  const unsaved = shown?.unsaved === true
  const chatFileActions = file.actions.filter(({ id }) => !unsaved || id === 'versions')
  const actions: ActionSheetAction[] = chatFileActions.map((action) => ({
    ...action,
    onPress: () => {
      setAsked(true)
      // What was just written belongs in the copy too.
      void leave().then(action.onPress)
    }
  }))
  if (unsaved && sharer) {
    actions.unshift({
      id: 'download-shown',
      label: t('files.chatFile.downloadUnsaved', 'Download with my edits'),
      icon: Download,
      closeBeforePress: true,
      onPress: () => void downloadShown()
    })
  }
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
    copyFile,
    copyText: {
      label:
        copyable !== null && copiedText === copyable
          ? copiedLabel
          : t('files.chatFile.copyText', 'Copy text'),
      onPress: () => copy(shown?.text ?? '')
    },
    asked,
    copied: copyable !== null && copiedText === copyable,
    copiedLabel,
    copyAnnouncement
  }
}
