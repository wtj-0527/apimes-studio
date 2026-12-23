import { useState, type ReactNode } from 'react'
import { Text } from 'react-native'
import { Download } from '../../../../components/icons/app-icons'
import type { Translate } from '../../../../i18n/mobile-i18n'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { ActionSheetModal } from '../../../../components/sheets/ActionSheetModal'
import { useImageActions } from '../../../../platform/image-actions/image-actions'
import { ImageActionRefusedError } from '../../../../platform/image-actions/image-actions-contract'
import { useFileSharer } from '../../../../platform/file-sharing/file-sharer'
import { FileShareRefusedError } from '../../../../platform/file-sharing/file-sharer-contract'
import {
  startMobileBotFileDownload,
  useMobileBotFileState,
  type MobileBotFileState
} from '../../../../files/attachments/mobile-bot-file-downloads'
import { type } from '../../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'

/** A picture a bot sent: long press offers Save, to Photos where the shell can, else as its file. */
export function MobileBotImage({
  path,
  renderImage
}: {
  path: string
  /** Draws the picture; `onSave` is absent when this phone can't save it. */
  renderImage: (onSave: ((uri: string) => void) | undefined) => ReactNode
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const actionsFor = useImageActions()
  const sharer = useFileSharer()
  const fileState = useMobileBotFileState(path)
  const [asking, setAsking] = useState<string | null>(null)
  const [photoNote, setPhotoNote] = useState<string | null>(null)
  // The fallback card shows its own progress: only a save started here is told under the picture.
  const [savingFile, setSavingFile] = useState(false)
  const save = (uri: string): void => {
    setPhotoNote(null)
    const act = actionsFor?.(uri)
    if (act) {
      act('save').then(
        () => setPhotoNote(t('chat.nativeChatImageViewer.imageSaved', 'Image saved')),
        (error: unknown) => setPhotoNote(photoRefusal(t, error))
      )
    } else if (sharer) {
      setSavingFile(true)
      startMobileBotFileDownload(sharer, path)
    }
  }
  const note = photoNote ?? (savingFile ? fileNote(fileState, t) : null)
  return (
    <>
      {renderImage(actionsFor || sharer ? setAsking : undefined)}
      {note ? (
        <Text style={styles.note} accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : null}
      <ActionSheetModal
        visible={asking !== null}
        onClose={() => setAsking(null)}
        actions={[
          {
            id: 'save',
            label: t('chat.botImage.save', 'Save'),
            icon: Download,
            // Photos and the save picker are system UI, which must wait for the sheet to leave.
            closeBeforePress: true,
            onPress: () => asking && save(asking)
          }
        ]}
        cancelLabel={t('chat.botImage.cancel', 'Cancel')}
      />
    </>
  )
}

function photoRefusal(t: Translate, error: unknown): string {
  if (error instanceof ImageActionRefusedError) {
    return error.reason === 'photos-access-denied'
      ? t('chat.nativeChatImageViewer.photosAccessDenied', 'Allow APIMes to add photos in Settings')
      : t('chat.nativeChatImageViewer.imageTooLarge', 'This image is too large')
  }
  return t('chat.nativeChatImageViewer.saveFailed', "Couldn't save image")
}

function fileNote(state: MobileBotFileState, t: Translate): string | null {
  switch (state.status) {
    case 'running':
      return t('chat.botImage.saving', 'Saving…')
    case 'done':
      return t('chat.nativeChatImageViewer.imageSaved', 'Image saved')
    case 'failed':
      return state.error instanceof FileShareRefusedError
        ? state.error.message
        : t('chat.nativeChatImageViewer.saveFailed', "Couldn't save image")
    case 'idle':
      return null
  }
}

const stylesSheet = themedStyleSheet((colors) => ({
  note: {
    ...type.chatMeta,
    color: colors.textMuted,
    marginTop: 2
  }
}))
