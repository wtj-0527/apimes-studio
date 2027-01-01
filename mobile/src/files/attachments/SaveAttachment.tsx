import {
  FileShareCancelledError,
  FileShareRefusedError
} from '../../platform/file-sharing/file-sharer-contract'
import { TransferLine } from '../../components/transfer/TransferLine'
import { useFileProgress } from './use-file-progress'
import { chatFileBaseName } from '../../../../src/shared/native-chat/attachments/chat-file-name'
import { markMobileBotFileSaved } from './mobile-bot-file-downloads'
import { SavedFileActions, useSavedFileOpener } from './SavedFileActions'
import { useRef, useState } from 'react'
import { Text, View } from 'react-native'
import { SheetPrimaryButton } from '../../components/sheets/SheetPrimaryButton'
import { layout, spacing } from '../../theme/mobile-theme'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useFileSharer } from '../../platform/file-sharing/file-sharer'
import { useThemedStyles } from '../../theme/themed-styles'
import { chatAttachmentPreviewStylesSheet } from '../preview/mobile-file-preview-styles'

export function SaveAttachment({
  path,
  savedOnly = false
}: {
  path: string
  /** Offers nothing until the file is on this phone. */
  savedOnly?: boolean
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(chatAttachmentPreviewStylesSheet)
  const sharer = useFileSharer()
  const { saved, note } = useSavedFileOpener(path, sharer)
  const pending = useRef<(() => void) | null>(null)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const progress = useFileProgress(sharer, saving, path)
  if (!sharer || (savedOnly && !saved)) {
    return null
  }
  const save = async () => {
    if (pending.current) {
      return
    }
    const cancel = () => {
      pending.current = null
      sharer.cancel(path)
      setSaving(false)
    }
    pending.current = cancel
    setFailure(null)
    setSaving(true)
    try {
      await sharer.share({ attachmentPath: path })
      if (sharer.open && pending.current === cancel) {
        markMobileBotFileSaved(path)
      }
    } catch (error) {
      if (pending.current === cancel && !(error instanceof FileShareCancelledError)) {
        setFailure(
          error instanceof FileShareRefusedError
            ? error.message
            : t(
                'chat.attachmentPreview.saveFailed',
                'File not saved. Check the connection, free space and the computer’s file limit, then retry from the start.'
              )
        )
      }
    } finally {
      if (pending.current === cancel) {
        setSaving(false)
        pending.current = null
      }
    }
  }
  return (
    <View
      style={{
        paddingHorizontal: layout.screenInset,
        paddingVertical: spacing.md,
        gap: spacing.sm
      }}
    >
      {(failure ?? note) ? <Text style={styles.errorText}>{failure ?? note}</Text> : null}
      {progress ? (
        <TransferLine bytes={progress.bytes} total={progress.total} align="center" />
      ) : null}
      {saved && !saving ? (
        <SavedFileActions
          name={chatFileBaseName(path)}
          saved={saved}
          openLabel={t('chat.botFile.openWith', 'Open with…')}
        />
      ) : (
        <SheetPrimaryButton
          label={
            saving
              ? t('chat.attachmentPreview.cancelSave', 'Saving… Cancel')
              : sharer.open
                ? t('chat.botFile.download', 'Download')
                : t('chat.botFile.saveOrShare', 'Save or share…')
          }
          onPress={saving ? () => pending.current?.() : () => void save()}
        />
      )}
    </View>
  )
}
