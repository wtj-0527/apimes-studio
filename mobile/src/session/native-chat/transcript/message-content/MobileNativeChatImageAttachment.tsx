import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Image as ImageIcon } from '../../../../components/icons/app-icons'
import { Image, Pressable, Text, View, type HostInstance } from 'react-native'
import { MobileMarkdownRemoteImageGate } from '../../../../components/markdown/blocks/MobileMarkdownRemoteImageGate'
import { classifyRemoteImageRefBlock } from '../../../../../../src/shared/native-chat/media/remote-chat-image-url'
import type { NativeChatViewedImage } from '../../../../../../src/shared/native-chat/tools/native-chat-tool-viewed-images'
import {
  MobileNativeChatImageRowContext,
  MobileNativeChatRowOverlaysContext,
  type MobileNativeChatViewedImage
} from '../message-actions/mobile-native-chat-row-overlays'
import { isChatAttachmentStorePath } from '../../../../../../src/shared/native-chat/attachments/native-chat-text-attachment-references'
import { useNearScreen } from '../../../../files/chat-files/use-mobile-chat-file-cover'
import { useMobileChatFileEdit } from '../../../../files/chat-files/mobile-chat-file-edits'
import {
  readMobileChatPicture,
  type MobileChatPicture
} from '../../visual/mobile-chat-picture-preview'
import {
  isRenderableImageUri,
  type MobileNativeChatImageSource
} from '../../visual/mobile-native-chat-image-preview'
import { mobileNativeChatImageLabel } from './mobile-native-chat-image-label'
import { stylesSheet } from '../messages/mobile-native-chat-message-styles'
import { chatReadingSize } from '../../../../theme/chat-reading-size'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { pressedStyle, typography } from '../../../../theme/mobile-theme'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import { useThemedStyles } from '../../../../theme/themed-styles'

export function ImageAttachment({
  block,
  fontScale,
  onLongPress,
  allowRemote = false
}: {
  block: NativeChatViewedImage
  fontScale: number
  onLongPress?: () => void
  allowRemote?: boolean
}): React.JSX.Element {
  const remote = !allowRemote ? classifyRemoteImageRefBlock(block) : null
  if (remote) {
    const resolvedBlock = { ...block, url: remote.url }
    return (
      <MobileMarkdownRemoteImageGate
        key={remote.url}
        remote={remote}
        alt={block.alt}
        renderLoaded={() => (
          <ImageAttachment
            block={resolvedBlock}
            fontScale={fontScale}
            onLongPress={onLongPress}
            allowRemote
          />
        )}
      />
    )
  }
  return <ImageAttachmentContent block={block} fontScale={fontScale} onLongPress={onLongPress} />
}

type HostRead = {
  source: MobileNativeChatImageSource
  path: string
  round: number
  revision: number
  picture: MobileChatPicture | null
  /** Whether the file itself could not be read, even when `picture` is its saved copy. */
  fileFailed: boolean
  /** The connection the read went out on, so a failure from a since-replaced one retries. */
  connectedAt: number | null
}

/** The chat's own picture at `hostPath`, read again once it is edited or its host is back. */
function useHostPicture(
  imageSource: MobileNativeChatImageSource | null | undefined,
  hostPath: string | null,
  fallbackPath: string | undefined,
  /** The tile's view. */
  node: HostInstance | null
): { read: HostRead | null; round: number; retryRead: () => void } {
  const [round, setRound] = useState(0)
  const revision = useMobileChatFileEdit(hostPath ?? '')?.revision ?? 0
  const [hostRead, setHostRead] = useState<HostRead | null>(null)
  const latest =
    hostPath && hostRead?.path === hostPath && hostRead.source === imageSource ? hostRead : null
  const settled = latest?.round === round && latest.revision === revision
  // A chat's own file waits until its tile comes near; one that failed keeps trying where it is.
  const gated = hostPath !== null && isChatAttachmentStorePath(hostPath) && !latest?.fileFailed
  const near = useNearScreen(node, gated && !settled)
  const wanted = !settled && (near || !gated)
  useEffect(() => {
    if (!imageSource || !hostPath || !wanted) {
      return
    }
    const unmounted = new AbortController()
    const connectedAt = imageSource.client.getLastConnectedAt()
    const readHost = async (): Promise<void> => {
      const file = await readMobileChatPicture(imageSource, hostPath, revision, unmounted.signal)
      const fileFailed = file === null
      const picture =
        fileFailed && fallbackPath
          ? await readMobileChatPicture(imageSource, fallbackPath, 0, unmounted.signal)
          : file
      if (!unmounted.signal.aborted) {
        setHostRead({
          source: imageSource,
          path: hostPath,
          round,
          revision,
          picture,
          fileFailed,
          connectedAt
        })
      }
    }
    void readHost()
    return () => unmounted.abort()
  }, [imageSource, hostPath, fallbackPath, revision, round, wanted])
  // A retry keeps drawing the copy it hopes to replace.
  const read = latest && (latest.round === round || latest.picture !== null) ? latest : null
  const failedOn = read?.fileFailed && read.round === round ? read.connectedAt : undefined
  useEffect(() => {
    if (failedOn === undefined || !imageSource) {
      return
    }
    // A read that failed while the host was away retries on the next connection, even one already up.
    const { client } = imageSource
    const reconnected = (): boolean =>
      client.getState() === 'connected' && client.getLastConnectedAt() !== failedOn
    if (reconnected()) {
      setRound((value) => value + 1)
      return
    }
    return client.onStateChange(() => {
      if (reconnected()) {
        setRound((value) => value + 1)
      }
    })
  }, [failedOn, imageSource])
  return { read, round, retryRead: () => setRound((value) => value + 1) }
}

// Host paths cannot load on the phone; the chat's host reads them. A device preview that no longer
// decodes falls back to that read, and a failed read stays retryable.
export function ImageAttachmentContent({
  block,
  fontScale,
  onLongPress,
  tile = false,
  unavailable: fallback,
  note
}: {
  block: NativeChatViewedImage
  fontScale: number
  onLongPress?: () => void
  /** Small and square, to stand beside others. */
  tile?: boolean
  unavailable?: React.ReactNode
  /** Goes under the picture, not under what stands in for it. */
  note?: React.ReactNode
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const { openImage, registerImage, failImage, imageSource } = useContext(
    MobileNativeChatRowOverlaysContext
  )
  const thumb = useRef<HostInstance>(null)
  const [node, setNode] = useState<HostInstance | null>(null)
  const attach = useCallback((view: HostInstance | null) => {
    thumb.current = view
    setNode(view)
  }, [])
  const direct = block.url ?? block.path
  const [failedDirect, setFailedDirect] = useState<string | null>(null)
  const renderable = isRenderableImageUri(direct) && direct !== failedDirect ? direct : null
  const hostPath =
    !renderable && imageSource && block.path && !isRenderableImageUri(block.path)
      ? block.path
      : null
  const { read, round, retryRead } = useHostPicture(imageSource, hostPath, block.fallbackPath, node)
  const hostReadFailed = read !== null && read.picture === null
  const uri = renderable ?? read?.picture?.uri ?? null
  const readOriginal = renderable ? undefined : read?.picture?.readOriginal
  const label = block.alt?.trim() || t('chat.nativeChatProse.attachedImage', 'Attached image')
  // Keyed by the block, not the URI drawn, so a preview falling back to the host keeps an open viewer's place.
  const source = renderable || hostPath || failedDirect ? (block.path ?? direct ?? null) : null
  const failed = hostReadFailed || (failedDirect !== null && !hostPath)
  const row = useContext(MobileNativeChatImageRowContext)
  const slot = useMemo(() => (source ? { row, source } : null), [source, row])
  const viewed = useMemo<MobileNativeChatViewedImage | null>(
    () => (slot ? { uri, label, slot, readOriginal, ...(failed ? { failed: true } : {}) } : null),
    [slot, uri, label, readOriginal, failed]
  )
  // Joins before it loads, so the viewer can step to it and show it once it arrives.
  useEffect(
    () => (viewed ? registerImage?.(viewed, () => thumb.current) : undefined),
    [viewed, registerImage]
  )
  // Never the host's path (another person's folders on a shared agent): the desktop's label.
  const placeholder = `🖼 ${block.path ? mobileNativeChatImageLabel(block, t) : label}`
  const thumbStyle = tile ? styles.imageTile : styles.imageThumb
  if (hostPath && !read) {
    if (round === 0) {
      return <View ref={attach} style={thumbStyle} accessibilityLabel={label} />
    }
    // A retry keeps the row's place and says it is working; the read can wait up to 15 s.
    const loading = t('chat.nativeChatProse.imageLoading', 'Loading image…')
    return (
      <View
        ref={attach}
        accessible
        accessibilityLabel={`${label}. ${loading}`}
        accessibilityLiveRegion="polite"
      >
        <Text style={[styles.imageRef, { fontSize: chatReadingSize().body * fontScale }]}>
          {placeholder}
        </Text>
        <Text style={[styles.imageRetry, { fontSize: typography.metaSize * fontScale }]}>
          {loading}
        </Text>
      </View>
    )
  }
  if (viewed && !uri && readOriginal) {
    return (
      <Pressable
        ref={attach}
        style={({ pressed }) => [thumbStyle, styles.imageWaiting, pressed && pressedStyle]}
        onPress={() => openImage?.(viewed)}
        onLongPress={onLongPress}
        accessibilityRole="imagebutton"
        accessibilityLabel={label}
        accessibilityHint={t('chat.nativeChatProse.openImageHint', 'Opens the image full size')}
      >
        <ImageIcon size={20} color={colors.textMuted} strokeWidth={2} />
        {tile ? null : (
          <Text style={styles.imageRetry} numberOfLines={1}>
            {block.path ? mobileNativeChatImageLabel(block, t) : label}
          </Text>
        )}
      </Pressable>
    )
  }
  if (!viewed || !uri) {
    const retry = hostPath ? retryRead : failedDirect ? () => setFailedDirect(null) : null
    if (fallback) {
      return <>{fallback}</>
    }
    if (!retry) {
      return (
        <Text
          ref={attach}
          style={[styles.imageRef, { fontSize: chatReadingSize().body * fontScale }]}
        >
          {placeholder}
        </Text>
      )
    }
    const unavailable = t('chat.nativeChatProse.imageUnavailable', "Couldn't load image")
    return (
      <Pressable
        ref={attach}
        style={({ pressed }) => pressed && pressedStyle}
        onPress={retry}
        // Only a retry's outcome is announced, not every failed image as the chat first draws.
        accessibilityLiveRegion={round > 0 ? 'polite' : 'none'}
        onLongPress={onLongPress}
        accessibilityRole="button"
        accessibilityLabel={`${label}. ${unavailable}`}
        accessibilityHint={t('chat.nativeChatProse.retryImageHint', 'Tries to load it again')}
      >
        <Text style={[styles.imageRef, { fontSize: chatReadingSize().body * fontScale }]}>
          {placeholder}
        </Text>
        <Text style={[styles.imageRetry, { fontSize: typography.metaSize * fontScale }]}>
          {t('chat.nativeChatProse.imageRetry', "Couldn't load image · Tap to retry")}
        </Text>
      </Pressable>
    )
  }
  // An expired preview loads the host's copy; other undecodable images stay openable for the viewer.
  const onError = (): void => {
    if (renderable && imageSource && block.path && !isRenderableImageUri(block.path)) {
      setFailedDirect(renderable)
    } else {
      failImage?.(viewed)
    }
  }

  const image = (
    <Pressable
      ref={attach}
      style={({ pressed }) => pressed && pressedStyle}
      onPress={() => openImage?.(viewed)}
      onLongPress={onLongPress}
      accessibilityRole="imagebutton"
      accessibilityLabel={label}
      accessibilityHint={t('chat.nativeChatProse.openImageHint', 'Opens the image full size')}
    >
      <Image
        source={{ uri }}
        style={thumbStyle}
        resizeMode={tile ? 'cover' : 'contain'}
        onError={onError}
      />
    </Pressable>
  )
  return note ? (
    <View>
      {image}
      {note}
    </View>
  ) : (
    image
  )
}
