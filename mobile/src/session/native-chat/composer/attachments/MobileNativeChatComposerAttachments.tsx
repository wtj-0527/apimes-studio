import type { MobileNativeChatImageSource } from '../../visual/mobile-native-chat-image-preview'
import { useMobileComposerImagePreview } from './use-mobile-composer-image-preview'
import type { Translate } from '../../../../i18n/mobile-i18n'
import { shouldContainCoverThumbnail } from '../../../../../../src/shared/file-preview/image-thumbnail-fit'
import type { SupportedUiLocale } from '../../../../../../src/shared/i18n/ui-locale'
import { useMobileTranslation, useMobileUiLocale } from '../../../../i18n/use-mobile-translation'
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, Text, View } from 'react-native'
import { Image as ImageIcon, X, AlertCircle } from '../../../../components/icons/app-icons'
import { pressedStyle } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { formatPreviewByteLength } from '../../../../files/preview/mobile-file-preview-response'
import type { PendingNativeChatImage } from './mobile-native-chat-image-attachment'
import type { PendingNativeChatFile } from './mobile-native-chat-file-attachment'
import { useMobileNativeChatOpenFile } from '../../links/mobile-native-chat-open-file-context'
import { MobileNativeChatRowOverlaysContext } from '../../transcript/message-actions/mobile-native-chat-row-overlays'
import { useContext, useState, createElement } from 'react'
import { MobileImageViewer } from '../../../../files/media/presentation/MobileImageViewer'
import { MobileImageViewerActions } from '../../visual/MobileImageViewerActions'
import { chatTextAttachmentName } from '../../../../../../src/shared/native-chat/attachments/native-chat-text-attachment-references'
import { mobileFileTypeIcon } from '../../../../files/attachments/mobile-file-type-icon'
import { splitChatFileName } from '../../../../../../src/shared/native-chat/attachments/chat-file-name'
import { MiddleEllipsisText } from '../../../../components/text/MiddleEllipsisText'
import { composerAttachmentStylesSheet } from './composer-attachment-styles'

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

function ComposerImageThumb({
  image,
  index,
  numbered,
  imageSource,
  onOpen,
  onRemove
}: {
  image: PendingNativeChatImage
  index: number
  numbered: boolean
  imageSource: MobileNativeChatImageSource | undefined
  onOpen: (uri: string, label: string) => void
  onRemove?: (id: string) => void
}): React.JSX.Element {
  const colors = useMobileColors()
  const styles = useThemedStyles(composerAttachmentStylesSheet)
  const t = useMobileTranslation()
  const { uri, loading, onError } = useMobileComposerImagePreview(image, imageSource)
  const [containedUri, setContainedUri] = useState<string | null>(null)
  const label = imageLabel(image.path, t)
  const fit = containedUri === uri ? 'contain' : 'cover'
  const onSize = (width: number, height: number) =>
    setContainedUri(shouldContainCoverThumbnail(width, height) ? uri : null)

  return (
    <View style={styles.thumb}>
      {uri ? (
        <Pressable
          style={({ pressed }) => [styles.thumbButton, pressed && pressedStyle]}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={t('chat.nativeChatProse.openImageHint', 'Opens the image full size')}
          onPress={() => onOpen(uri, label)}
        >
          {Platform.OS === 'web' ? (
            // React Native Web forwards the load event after decode, when its target can be null.
            <img
              src={uri}
              alt=""
              draggable={false}
              style={{ width: '100%', height: '100%', objectFit: fit, pointerEvents: 'none' }}
              onLoad={({ currentTarget }) =>
                onSize(currentTarget.naturalWidth, currentTarget.naturalHeight)
              }
              onError={onError}
            />
          ) : (
            <Image
              source={{ uri }}
              style={styles.thumbImage}
              resizeMode={fit}
              onLoad={({ nativeEvent: { source } }) =>
                onSize(source?.width ?? 0, source?.height ?? 0)
              }
              onError={onError}
            />
          )}
        </Pressable>
      ) : (
        <View style={styles.thumbFallback} accessible accessibilityLabel={label}>
          {loading ? null : <ImageIcon size={17} color={colors.textSecondary} strokeWidth={2} />}
        </View>
      )}
      {image.path ? null : (
        <View
          style={styles.uploading}
          pointerEvents="none"
          accessibilityLabel={t('chat.composerAttachments.uploadingImage', 'Uploading image')}
        >
          <ActivityIndicator size="small" color={colors.onAccent} />
        </View>
      )}
      {numbered ? (
        <View style={styles.number} pointerEvents="none">
          <Text style={styles.numberText}>{index + 1}</Text>
        </View>
      ) : null}
      {onRemove ? (
        <RemoveBadge
          label={t('chat.composerAttachments.removeImage', 'Remove image')}
          onPress={() => onRemove(image.id)}
        />
      ) : null}
    </View>
  )
}

export function MobileNativeChatComposerAttachments({
  images,
  files,
  imageSource,
  onRemoveImage,
  onRemoveFile,
  notice,
  onDismissNotice,
  sharing = false,
  numbered = false
}: {
  /** An image with no path yet is still uploading. */
  images: readonly PendingNativeChatImage[]
  files: readonly PendingNativeChatFile[]
  /** Overrides row-overlay context for composers mounted outside MobileNativeChatRowOverlaysHost. */
  imageSource?: MobileNativeChatImageSource
  onRemoveImage?: (id: string) => void
  onRemoveFile?: (id: string) => void
  /** Why the last pick added nothing, such as a file over the size limit; drawn above the chips. */
  notice?: string | null
  onDismissNotice?: () => void
  /** Each image shows its number, the N of the [Image #N] the words name it by. */
  sharing?: boolean
  numbered?: boolean
}): React.JSX.Element | null {
  const colors = useMobileColors()
  const styles = useThemedStyles(composerAttachmentStylesSheet)
  const t = useMobileTranslation()
  const locale = useMobileUiLocale()
  const onOpenFile = useMobileNativeChatOpenFile()
  const { openImage, imageSource: contextImageSource } = useContext(
    MobileNativeChatRowOverlaysContext
  )
  const resolvedImageSource = imageSource ?? contextImageSource
  const [localPreview, setLocalPreview] = useState<{
    readonly id: string
    readonly uri: string
    readonly label: string
  } | null>(null)
  const activeLocalPreview =
    !openImage && localPreview !== null && images.some((image) => image.id === localPreview.id)
      ? localPreview
      : null
  if (localPreview !== null && activeLocalPreview === null) {
    setLocalPreview(null)
  }
  const noticeRow = notice ? (
    <View style={styles.notice} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <AlertCircle size={15} color={colors.statusRed} strokeWidth={2} />
      <Text style={styles.noticeText}>{notice}</Text>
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
  const openPreview = (id: string, uri: string, label: string): void => {
    if (openImage) {
      openImage({ uri, label })
    } else {
      setLocalPreview({ id, uri, label })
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
        contentContainerStyle={[styles.stripContent, sharing && { paddingLeft: 0 }]}
      >
        {images.map((image, index) => (
          <ComposerImageThumb
            key={image.id}
            image={image}
            index={index}
            numbered={numbered}
            imageSource={resolvedImageSource}
            onOpen={(uri, label) => openPreview(image.id, uri, label)}
            onRemove={onRemoveImage}
          />
        ))}
        {files.map((file) => {
          const label = chatTextAttachmentName(file.name, pastedText)
          if (file.retryShare) {
            return (
              <View key={file.id} style={[styles.fileCard, styles.failedShare]}>
                <View style={styles.fileText}>
                  <MiddleEllipsisText text={label} style={styles.fileName} />
                  <Text style={[styles.fileMeta, { color: colors.statusRed }]}>
                    {file.progress ?? t('incomingShare.notUploaded', 'Not uploaded')}
                  </Text>
                  <Pressable accessibilityRole="button" onPress={file.retryShare} hitSlop={5}>
                    <Text style={styles.fileName}>{t('incomingShare.retry', 'Retry')}</Text>
                  </Pressable>
                </View>
                {onRemoveFile ? (
                  <RemoveBadge
                    label={t('chat.composerAttachments.removeFile', 'Remove {{name}}', {
                      name: label
                    })}
                    onPress={() => onRemoveFile(file.id)}
                  />
                ) : null}
              </View>
            )
          }
          const { stem, extension } = splitChatFileName(label)
          return (
            <View key={file.id} style={[styles.fileCard, sharing && styles.shareCard]}>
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
                  {file.progress ?? composerFileMeta(file, t, locale)}
                </Text>
              </Pressable>
              {file.path === null && !file.progress ? (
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
      {activeLocalPreview ? (
        <MobileImageViewer
          uri={activeLocalPreview.uri}
          label={activeLocalPreview.label}
          actions={MobileImageViewerActions}
          onClose={() => setLocalPreview(null)}
        />
      ) : null}
    </>
  )
}

function RemoveBadge({ label, onPress }: { label: string; onPress: () => void }) {
  const colors = useMobileColors()
  const styles = useThemedStyles(composerAttachmentStylesSheet)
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
