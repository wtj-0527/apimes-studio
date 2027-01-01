import { useContext, useState } from 'react'
import { TransferLine } from '../../../../components/transfer/TransferLine'
import { Text, View } from 'react-native'
import { chatFileBaseName } from '../../../../../../src/shared/native-chat/attachments/chat-file-name'
import { isAgentInlineImagePath } from '../../../../../../src/shared/native-chat/input/composer/agent-inline-image-types'
import { botChatFilePath } from '../../../../../../src/shared/native-chat/attachments/native-chat-text-attachment-references'
import type { NativeChatBlock } from '../../../../../../src/shared/native-chat/native-chat-types'
import { Download } from '../../../../components/icons/app-icons'
import type { ActionSheetAction } from '../../../../components/sheets/ActionSheetModal'
import type { Translate } from '../../../../i18n/mobile-i18n'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { useImageActions } from '../../../../platform/image-actions/image-actions'
import { ImageActionRefusedError } from '../../../../platform/image-actions/image-actions-contract'
import { spacing, type } from '../../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'
import { readHostChatImage } from '../../visual/mobile-native-chat-image-preview'
import { MobileNativeChatRowOverlaysContext } from '../message-actions/mobile-native-chat-row-overlays'
import { MobileBotFileCard } from './MobileBotFileCard'
import { MobileChatFileSheets } from './MobileChatFileSheets'
import { ImageAttachmentContent } from './MobileNativeChatImageAttachment'
import { useMobileChatFileCard } from './use-mobile-chat-file-card'

/** The pictures drawn in one row from `block` on: empty for one an earlier block's row already holds,
 *  null when `block` is no picture. */
export function mobileBotPictureRow(
  blocks: readonly NativeChatBlock[],
  block: NativeChatBlock
): string[] | null {
  const picture = (at: NativeChatBlock | undefined): string | null => {
    const path = at ? botChatFilePath(at) : null
    return path && isAgentInlineImagePath(path) ? path : null
  }
  const own = picture(block)
  if (!own) {
    return null
  }
  const from = blocks.indexOf(block)
  if (picture(blocks[from - 1])) {
    return []
  }
  const paths = [own]
  for (let next = from + 1; from !== -1; next += 1) {
    const path = picture(blocks[next])
    if (!path) {
      break
    }
    paths.push(path)
  }
  return paths
}

type Press = { fontScale: number; onLongPress?: (() => void) | undefined }

/** Pictures a bot sent, side by side as on desktop. */
export function MobileBotImages({
  paths,
  ...press
}: Press & { paths: readonly string[] }): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  return (
    <View style={styles.row}>
      {[...new Set(paths)].map((path) => (
        <MobileBotImage key={path} path={path} {...press} />
      ))}
    </View>
  )
}

/** A long press offers what a file's ⋯ does, with Photos in place of a download where the phone can. */
function MobileBotImage({
  path,
  fontScale,
  onLongPress
}: Press & { path: string }): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const actionsFor = useImageActions()
  const { imageSource } = useContext(MobileNativeChatRowOverlaysContext)
  const controls = useMobileChatFileCard(path)
  const [photoNote, setPhotoNote] = useState<string | null>(null)
  const saveToPhotos = async (): Promise<void> => {
    if (!imageSource || !actionsFor) {
      return
    }
    setPhotoNote(t('chat.botImage.saving', 'Saving…'))
    try {
      // The tile may hold only a small preview.
      const uri = await readHostChatImage(imageSource, path, new AbortController().signal)
      const act = uri === null ? null : actionsFor(uri)
      if (!act) {
        throw new Error('The picture could not be read.')
      }
      await act('save')
      setPhotoNote(t('chat.nativeChatImageViewer.imageSaved', 'Image saved'))
    } catch (error) {
      setPhotoNote(photoRefusal(t, error))
    }
  }
  const actions: ActionSheetAction[] =
    actionsFor && imageSource
      ? [
          {
            id: 'save',
            label: t('chat.botImage.save', 'Save'),
            icon: Download,
            closeBeforePress: true,
            onPress: () => void saveToPhotos()
          },
          ...controls.actions.filter(({ id }) => id !== 'download')
        ]
      : controls.actions
  const note = photoNote ?? controls.news
  return (
    <>
      <ImageAttachmentContent
        block={{ type: 'image-ref', path, alt: chatFileBaseName(path) }}
        fontScale={fontScale}
        tile
        onLongPress={actions.length > 0 ? () => controls.setSheet('menu') : onLongPress}
        unavailable={<MobileBotFileCard path={path} />}
        note={
          !photoNote && controls.transfer ? (
            <View style={styles.note}>
              <TransferLine {...controls.transfer} style={type.chatMeta} />
            </View>
          ) : note ? (
            <Text style={styles.note} numberOfLines={3} accessibilityLiveRegion="polite">
              {note}
            </Text>
          ) : null
        }
      />
      <MobileChatFileSheets path={path} controls={{ ...controls, actions }} />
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

const stylesSheet = themedStyleSheet((colors) => ({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  // As wide as the picture's tile.
  note: { ...type.chatMeta, color: colors.textMuted, marginTop: 2, maxWidth: 160 }
}))
