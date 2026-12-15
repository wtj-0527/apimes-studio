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
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle')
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
      setState('idle')
    }
    pending.current = cancel
    setState('saving')
    try {
      await sharer.share({ attachmentPath: path })
      if (pending.current === cancel) {
        setState('idle')
      }
    } catch {
      if (pending.current === cancel) {
        setState('failed')
      }
    } finally {
      if (pending.current === cancel) {
        pending.current = null
      }
    }
  }
  return (
    <View>
      {state === 'failed' ? (
        <Text style={styles.stateText}>
          {t(
            'chat.attachmentPreview.saveFailed',
            'File not saved. Check the connection, free space and the computer’s file limit, then retry from the start.'
          )}
        </Text>
      ) : null}
      {state === 'saving' ? (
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
