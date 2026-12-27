import {
  createElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode
} from 'react'
import { useFocusEffect } from 'expo-router'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { Maximize2, Play } from '../../../../components/icons/app-icons'
import {
  useMobileChatAttachmentReader,
  TEXT_ATTACHMENT_HOST_UPDATE_ERROR
} from '../../../../files/attachments/mobile-chat-attachment-read'
import { formatAttachmentPreviewError } from '../../../../files/attachments/attachment-preview-error'
import { useMobileChatAttachmentDownload } from '../../../../files/attachments/use-mobile-chat-attachment-download'
import { MobileMediaPlayback } from '../../../../files/media/MobileMediaPlayback'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { useClientState } from '../../../../query/host-mutation'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import { AttachmentOverSizeLimitError } from '../../../../../../src/shared/agent-session/agent-session-attachment-paged-read'
import { filePreviewForPath } from '../../../../../../src/shared/file-preview/file-preview-kind'
import {
  chatFileBaseName,
  splitChatFileName
} from '../../../../../../src/shared/native-chat/attachments/chat-file-name'
import { pressedStyle } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { inlineVideoStylesSheet, PORTRAIT_VIDEO_MAX_HEIGHT } from './mobile-inline-video-styles'

type Action = {
  Icon: ComponentType<{ size?: number; color?: string }>
  label: string
  run: () => void
}

const KNOWN_LIMIT = 100
// Kept past the row: a video scrolled back to is laid out at once and goes on where it stopped.
const known = new Map<string, { ratio: number; time: number }>()

function remember(path: string, patch: Partial<{ ratio: number; time: number }>): void {
  const next = { ratio: 16 / 9, time: 0, ...known.get(path), ...patch }
  known.delete(path)
  known.set(path, next)
  const oldest = known.keys().next()
  if (known.size > KNOWN_LIMIT && !oldest.done) {
    known.delete(oldest.value)
  }
}

/** A video played where it sits in the chat, read from the computer in parts as it plays. */
export function MobileInlineVideo({
  client,
  path,
  caption,
  action,
  footer,
  onEnlarge,
  onProblem
}: {
  client: RpcClient
  path: string
  caption: string
  action: Action | null
  /** A saved video's actions, under its name. */
  footer?: ReactNode
  /** Opens the full-page player, for a phone whose page can't go full screen itself. */
  onEnlarge?: () => void
  /** Why it can't play here. Must be stable. */
  onProblem: (reason: string) => void
}): React.JSX.Element {
  const styles = useThemedStyles(inlineVideoStylesSheet)
  const t = useMobileTranslation()
  const mimeType = filePreviewForPath(path)?.mimeType ?? 'video/mp4'
  const clientState = useClientState(client)
  const read = useMobileChatAttachmentReader(client, clientState)
  const mediaRef = useRef<HTMLVideoElement | null>(null)
  const [pressed, setPressed] = useState(false)
  // Set when Play was pressed before the player was there.
  const [playOnReady, setPlayOnReady] = useState(false)
  const [wantsWhole, setWantsWhole] = useState(false)
  const [ratio, setRatio] = useState(() => known.get(path)?.ratio ?? 16 / 9)
  const [ownFullScreen, setOwnFullScreen] = useState(true)
  const { state, attempt, downloadInFull } = useMobileChatAttachmentDownload({
    read,
    ready: clientState === 'connected',
    path,
    kind: 'video',
    mimeType,
    holdWhole: !wantsWhole
  })
  if (pressed && state.status === 'held' && !wantsWhole) {
    setWantsWhole(true)
  }
  const error = state.status === 'error' ? state.error : null
  useEffect(() => {
    if (error !== null) {
      onProblem(
        error instanceof AttachmentOverSizeLimitError
          ? t(
              'chat.botFile.videoTooLarge',
              'This video is too large to play here. Download it to watch.'
            )
          : error instanceof Error && error.message === TEXT_ATTACHMENT_HOST_UPDATE_ERROR
            ? t(
                'chat.attachmentPreview.hostUpdateFeature',
                'Attachment previews need a newer version.'
              )
            : error instanceof Error
              ? formatAttachmentPreviewError(error.message, t)
              : t('files.fileMediaPreview.loadFailed', 'Unable to load media')
      )
    }
  }, [error, onProblem, t])
  // A chat under another screen stays mounted.
  useFocusEffect(useCallback(() => () => mediaRef.current?.pause(), []))
  const onMetadata = useCallback(
    (video: HTMLVideoElement) => {
      const measure = (): void => {
        if (video.videoWidth > 0) {
          const next = video.videoWidth / video.videoHeight
          remember(path, { ratio: next })
          setRatio(next)
        }
      }
      measure()
      // WebKit learns a stream's picture size only after its metadata.
      video.onresize = measure
      const at = known.get(path)?.time ?? 0
      if (at > 0 && at < video.duration) {
        video.currentTime = at
      }
      video.ontimeupdate = () => remember(path, { time: video.ended ? 0 : video.currentTime })
      setOwnFullScreen(
        document.fullscreenEnabled || Reflect.get(video, 'webkitSupportsFullscreen') === true
      )
    },
    [path]
  )
  const name = chatFileBaseName(path)
  const { stem, extension } = splitChatFileName(name)
  const ready = state.status === 'ready' ? state : null
  const waiting = pressed && !ready
  const percent =
    state.status === 'loading' && wantsWhole && state.total > 0
      ? Math.floor((state.bytes * 100) / state.total)
      : null
  const playLabel = `${t('chat.botFile.playVideo', 'Play')}: ${name}`
  return (
    <View style={styles.container} testID="chat-inline-video">
      <View
        style={[
          styles.frame,
          { aspectRatio: ratio },
          ratio > 1 ? styles.landscape : { width: PORTRAIT_VIDEO_MAX_HEIGHT * ratio }
        ]}
      >
        {ready ? (
          <MobileMediaPlayback
            key={ready.uri ?? `stream-${attempt}`}
            uri={ready.uri}
            stream={ready.stream}
            autoPlay={playOnReady}
            mimeType={mimeType}
            title={name}
            onStreamFallback={() => {
              setPlayOnReady(pressed)
              downloadInFull()
            }}
            inline={{ mediaRef, controls: pressed, onMetadata, onFailure: onProblem }}
          />
        ) : null}
        {pressed && ready ? null : (
          <Pressable
            style={styles.play}
            disabled={waiting}
            accessibilityRole="button"
            accessibilityLabel={playLabel}
            accessibilityState={{ busy: waiting }}
            onPress={() => {
              setPressed(true)
              setPlayOnReady(!ready)
              void mediaRef.current?.play().catch(() => {})
            }}
          >
            <View style={styles.disc}>
              {waiting ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Play size={24} color="#ffffff" fill="#ffffff" />
              )}
            </View>
            {percent === null ? null : <Text style={styles.percent}>{`${percent}%`}</Text>}
          </Pressable>
        )}
        <View style={styles.actions} pointerEvents="box-none">
          {!ownFullScreen && onEnlarge ? (
            <OverlayButton
              action={{
                Icon: Maximize2,
                label: t('chat.botFile.enlargeVideo', 'Full screen'),
                run: onEnlarge
              }}
              name={name}
            />
          ) : null}
          {action ? <OverlayButton action={action} name={name} /> : null}
        </View>
      </View>
      <View style={styles.caption}>
        <Text style={[styles.captionText, styles.stem]} numberOfLines={1}>
          {stem}
        </Text>
        <Text style={styles.captionText}>{extension}</Text>
        <Text
          style={[styles.captionText, styles.meta]}
          numberOfLines={1}
          accessibilityLiveRegion="polite"
        >
          {caption}
        </Text>
      </View>
      {footer}
    </View>
  )
}

function OverlayButton({ action, name }: { action: Action; name: string }): React.JSX.Element {
  const styles = useThemedStyles(inlineVideoStylesSheet)
  return (
    <Pressable
      style={({ pressed }) => [styles.action, pressed && pressedStyle]}
      accessibilityRole="button"
      accessibilityLabel={`${action.label}: ${name}`}
      onPress={action.run}
    >
      <View style={styles.actionDisc}>
        {createElement(action.Icon, { size: 18, color: '#ffffff' })}
      </View>
    </Pressable>
  )
}
