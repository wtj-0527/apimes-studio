import {
  FileShareCancelledError,
  FileShareRefusedError
} from '../../platform/file-sharing/file-sharer-contract'
import { useCallback, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { Text, View } from 'react-native'
import { MobileStateButton } from '../../components/feedback/MobileStateView'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useFileSharer } from '../../platform/file-sharing/file-sharer'
import { useThemedStyles } from '../../theme/themed-styles'
import { chatAttachmentPreviewStylesSheet } from '../preview/mobile-file-preview-styles'

export function SaveAttachment({ path }: { path: string }) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(chatAttachmentPreviewStylesSheet)
  const sharer = useFileSharer()
  const pending = useRef<(() => void) | null>(null)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  useFocusEffect(useCallback(() => () => pending.current?.(), []))
  if (!sharer) {
    return null
  }
  const save = async () => {
    if (pending.current) {
      return
    }
    const cancel = () => {
      pending.current = null
      sharer.cancel()
      setSaving(false)
    }
    pending.current = cancel
    setFailure(null)
    setSaving(true)
    try {
      await sharer.share({ attachmentPath: path })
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
    <View>
      {failure ? <Text style={styles.stateText}>{failure}</Text> : null}
      {saving ? (
        <MobileStateButton
          label={t('chat.attachmentPreview.cancelSave', 'Saving… Cancel')}
          onPress={() => pending.current?.()}
        />
      ) : (
        <MobileStateButton
          label={t('chat.attachmentPreview.saveFile', 'Save file')}
          onPress={() => void save()}
        />
      )}
    </View>
  )
}
