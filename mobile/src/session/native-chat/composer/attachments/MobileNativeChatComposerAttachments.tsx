import { isRenderableImageUri } from '../../visual/mobile-native-chat-image-preview'
import type { Translate } from '../../../../i18n/mobile-i18n'
import type { SupportedUiLocale } from '../../../../../../src/shared/i18n/ui-locale'
import { useMobileTranslation, useMobileUiLocale } from '../../../../i18n/use-mobile-translation'
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from 'react-native'
import { AlertCircle, Image as ImageIcon, X } from '../../../../components/icons/app-icons'
import { mobileFileTypeIcon } from '../../../../files/attachments/mobile-file-type-icon'
import { splitChatFileName } from '../../../../../../src/shared/native-chat/attachments/chat-file-name'
import { concentricRadius, radii, spacing, pressedStyle } from '../../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { formatPreviewByteLength } from '../../../../files/preview/mobile-file-preview-response'
import type { PendingNativeChatImage } from './mobile-native-chat-image-attachment'
import type { PendingNativeChatFile } from './mobile-native-chat-file-attachment'
import { useMobileNativeChatOpenFile } from '../../links/mobile-native-chat-open-file-context'
import { MobileNativeChatRowOverlaysContext } from '../../transcript/message-actions/mobile-native-chat-row-overlays'
import { createElement, useContext, useState } from 'react'
import { MobileImageViewer } from '../../../../files/media/presentation/MobileImageViewer'
import { MobileImageViewerActions } from '../../visual/MobileImageViewerActions'
import { chatTextAttachmentName } from '../../../../../../src/shared/native-chat/attachments/native-chat-text-attachment-references'

const THUMB_SIZE = 58
// Items sit 12pt in from the composer box's edge (box padding plus strip padding).
const ITEM_RADIUS = concentricRadius(radii.floating, 12)

function composerFileMeta(
  file: Pick<PendingNativeChatFile, 'name' | 'mime' | 'byteLength'>,
  t: Translate,
  locale: SupportedUiLocale
) {
  const extension = /\.([a-z0-9]{1,8})$/i.exec(file.name)?.[1]
  const subtype = /^[^/]+\/([a-z0-9]{1,8})$/i.exec(file.mime)?.[1]
  const type = (extension ?? subtype ?? t('chat.composerAttachments.file', 'File')).toUpperCase()
  return t('chat.composerAttachments.fileMeta', '{{type}} · {{size}}', {
    type,
    size: formatPreviewByteLength(file.byteLength, t, locale)
  })
}

function imageLabel(path: string, t: Translate): string {
  return path.split(/[\\/]/).at(-1) || t('chat.composerAttachments.attachedImage', 'Attached image')
}

export function MobileNativeChatComposerAttachments({
  images,
  files,
  onRemoveImage,
  onRemoveFile,
  notice,
  onDismissNotice,
  numbered = false
}: {
  /** An image with no path yet is still uploading. */
  images: readonly PendingNativeChatImage[]
  files: readonly PendingNativeChatFile[]
  onRemoveImage?: (id: string) => void
  onRemoveFile?: (id: string) => void
  /** Why the last pick added nothing, such as a file over the size limit; drawn above the chips. */
  notice?: string | null
  onDismissNotice?: () => void
  /** Each image shows its number, the N of the [Image #N] the words name it by. */
  numbered?: boolean
}): React.JSX.Element | null {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const locale = useMobileUiLocale()
  const onOpenFile = useMobileNativeChatOpenFile()
  const { openImage } = useContext(MobileNativeChatRowOverlaysContext)
  const [localPreviewId, setLocalPreviewId] = useState<string | null>(null)
  const localPreviewImage =
    !openImage && localPreviewId !== null
      ? (images.find(
          (image) => image.id === localPreviewId && isRenderableImageUri(image.previewUri)
        ) ?? null)
      : null
  if (localPreviewId !== null && localPreviewImage === null) {
    setLocalPreviewId(null)
  }
  const noticeRow = notice ? (
    <View style={styles.notice} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <AlertCircle size={15} color={colors.statusRed} strokeWidth={2} />
      <Text style={styles.noticeText} numberOfLines={2}>
        {notice}
      </Text>
      {onDismissNotice ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('chat.composerAttachments.dismissNotice', 'Dismiss')}
          style={({ pressed }) => [styles.noticeDismiss, pressed && pressedStyle]}
          hitSlop={10}
          onPress={onDismissNotice}
        >
          <X size={14} color={colors.textMuted} strokeWidth={2.5} />
        </Pressable>
      ) : null}
    </View>
  ) : null
  if (images.length === 0 && files.length === 0) {
    return noticeRow
  }
  const openPreview = (image: PendingNativeChatImage, label: string): void => {
    if (openImage) {
      openImage({ uri: image.previewUri, label })
    } else {
      setLocalPreviewId(image.id)
    }
  }
  const pastedText = t('chat.textAttachmentPreview.pastedText', 'Pasted text')
  return (
    <>
      {noticeRow}
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        style={styles.strip}
        contentContainerStyle={styles.stripContent}
      >
        {images.map((image, index) => {
          const label = imageLabel(image.path, t)
          return (
            <View key={image.id} style={styles.thumb}>
              {isRenderableImageUri(image.previewUri) ? (
                <Pressable
                  style={({ pressed }) => [styles.thumbButton, pressed && pressedStyle]}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityHint={t(
                    'chat.nativeChatProse.openImageHint',
                    'Opens the image full size'
                  )}
                  onPress={() => openPreview(image, label)}
                >
                  <Image
                    source={{ uri: image.previewUri }}
                    style={styles.thumbImage}
                    resizeMode="cover"
                  />
                </Pressable>
              ) : (
                <View style={styles.thumbFallback} accessible accessibilityLabel={label}>
                  <ImageIcon size={17} color={colors.textSecondary} strokeWidth={2} />
                </View>
              )}
              {image.path ? null : (
                <View
                  style={styles.uploading}
                  pointerEvents="none"
                  accessibilityLabel={t(
                    'chat.composerAttachments.uploadingImage',
                    'Uploading image'
                  )}
                >
                  <ActivityIndicator size="small" color={colors.onAccent} />
                </View>
              )}
              {numbered ? (
                <View style={styles.number} pointerEvents="none">
                  <Text style={styles.numberText}>{index + 1}</Text>
                </View>
              ) : null}
              {onRemoveImage ? (
                <RemoveBadge
                  label={t('chat.composerAttachments.removeImage', 'Remove image')}
                  onPress={() => onRemoveImage(image.id)}
                />
              ) : null}
            </View>
          )
        })}
        {files.map((file) => {
          const label = chatTextAttachmentName(file.name, pastedText)
          const { stem, extension } = splitChatFileName(label)
          return (
            <View key={file.id} style={styles.fileCard}>
              <View style={styles.fileIcon}>
                {createElement(mobileFileTypeIcon(file.name), {
                  size: 17,
                  color: colors.textSecondary,
                  strokeWidth: 2
                })}
              </View>
              <Pressable
                style={styles.fileText}
                disabled={!file.path || !onOpenFile}
                accessibilityRole="button"
                onPress={() => file.path && onOpenFile?.(file.path)}
              >
                <View style={styles.fileNameRow}>
                  <Text style={[styles.fileName, styles.fileStem]} numberOfLines={1}>
                    {stem}
                  </Text>
                  <Text style={styles.fileName}>{extension}</Text>
                </View>
                <Text style={styles.fileMeta} numberOfLines={1}>
                  {composerFileMeta(file, t, locale)}
                </Text>
              </Pressable>
              {file.path === null ? (
                <View
                  style={styles.uploading}
                  accessibilityLabel={t(
                    'chat.composerAttachments.uploadingFile',
                    'Uploading {{name}}',
                    { name: chatTextAttachmentName(file.name, pastedText) }
                  )}
                >
                  <ActivityIndicator size="small" color={colors.onAccent} />
                </View>
              ) : null}
              {onRemoveFile ? (
                <RemoveBadge
                  label={t('chat.composerAttachments.removeFile', 'Remove {{name}}', {
                    name: chatTextAttachmentName(file.name, pastedText)
                  })}
                  onPress={() => onRemoveFile(file.id)}
                />
              ) : null}
            </View>
          )
        })}
      </ScrollView>
      {localPreviewImage ? (
        <MobileImageViewer
          uri={localPreviewImage.previewUri}
          label={imageLabel(localPreviewImage.path, t)}
          actions={MobileImageViewerActions}
          onClose={() => setLocalPreviewId(null)}
        />
      ) : null}
    </>
  )
}

function RemoveBadge({ label, onPress }: { label: string; onPress: () => void }) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.remove, pressed && pressedStyle]}
      onPress={onPress}
      // A 44 pt target around the 20 pt badge.
      hitSlop={12}
    >
      <X size={11} color={colors.textPrimary} strokeWidth={3} />
    </Pressable>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  strip: {
    flexGrow: 0,
    marginBottom: 10
  },
  stripContent: {
    gap: spacing.sm,
    // Room for the remove badges, which overhang their item's top-right corner.
    paddingTop: 5,
    paddingLeft: 2,
    paddingRight: 5
  },
  thumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: ITEM_RADIUS,
    backgroundColor: colors.composerControl
  },
  thumbButton: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: ITEM_RADIUS,
    overflow: 'hidden'
  },
  thumbImage: {
    width: '100%',
    height: '100%',
    borderRadius: ITEM_RADIUS
  },
  thumbFallback: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: ITEM_RADIUS,
    alignItems: 'center',
    justifyContent: 'center'
  },
  fileCard: {
    height: THUMB_SIZE,
    minWidth: 140,
    maxWidth: 220,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingLeft: 10,
    paddingRight: spacing.md,
    borderRadius: ITEM_RADIUS,
    backgroundColor: colors.composerControl
  },
  fileIcon: {
    width: 32,
    height: 36,
    borderRadius: concentricRadius(ITEM_RADIUS, 10),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgRaised
  },
  fileText: {
    flexShrink: 1,
    minWidth: 0
  },
  fileNameRow: {
    flexDirection: 'row',
    minWidth: 0
  },
  fileName: {
    color: colors.textPrimary,
    fontSize: 13,
    fontWeight: '500'
  },
  fileStem: {
    flexShrink: 1
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xsm,
    marginBottom: spacing.sm,
    paddingVertical: spacing.xsm,
    paddingLeft: 10,
    paddingRight: spacing.xs,
    borderRadius: ITEM_RADIUS,
    backgroundColor: colors.composerControl
  },
  noticeText: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 13
  },
  noticeDismiss: {
    width: 28,
    height: 28,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center'
  },
  fileMeta: {
    color: colors.textMuted,
    fontSize: 11.5,
    marginTop: 1
  },
  uploading: {
    ...StyleSheet.absoluteFill,
    borderRadius: ITEM_RADIUS,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.45)'
  },
  number: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.6)'
  },
  numberText: {
    color: colors.onAccent,
    fontSize: 10,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  // Keep most of the badge inside its item for Android touch delivery; strip padding protects the overhang.
  remove: {
    position: 'absolute',
    top: -5,
    right: -5,
    width: 20,
    height: 20,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgRaised,
    borderWidth: 2,
    borderColor: colors.composerSurface
  }
}))
