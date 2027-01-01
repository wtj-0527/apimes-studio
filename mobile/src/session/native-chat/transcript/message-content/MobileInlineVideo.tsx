import { createElement, useCallback, useState } from 'react'
import { TransferLine } from '../../../../components/transfer/TransferLine'
import { ActivityIndicator, Image, Pressable, Text, View, type HostInstance } from 'react-native'
import { mediaClock } from '../../../../../../src/shared/media-playback/media-clock'
import {
  chatFileBaseName,
  splitChatFileName
} from '../../../../../../src/shared/native-chat/attachments/chat-file-name'
import { Maximize2, Play } from '../../../../components/icons/app-icons'
import {
  mobileChatFileCoverUri,
  useMobileChatFileCover
} from '../../../../files/chat-files/use-mobile-chat-file-cover'
import { MobileMediaPlayback } from '../../../../files/media/MobileMediaPlayback'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import { pressedStyle } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { inlineVideoStylesSheet, PORTRAIT_VIDEO_MAX_HEIGHT } from './mobile-inline-video-styles'
import { useInlineMedia } from './use-inline-media'
import type { MobileChatFileTool } from './use-mobile-chat-file-card'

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

/** A video played where it sits in the chat: its cover until pressed, then read in parts as it plays. */
export function MobileInlineVideo({
  client,
  path,
  revision,
  caption,
  captionTransfer,
  tools,
  onEnlarge,
  onProblem
}: {
  client: RpcClient
  path: string
  revision: number
  caption: string
  /** What has arrived of its save, in place of `caption`. */
  captionTransfer: { bytes: number; total: number } | null
  tools: readonly MobileChatFileTool[]
  /** Opens the full-page player, for a phone whose page can't go full screen itself. */
  onEnlarge?: () => void
  /** Why it can't play here. Must be stable. */
  onProblem: (reason: string) => void
}): React.JSX.Element {
  const styles = useThemedStyles(inlineVideoStylesSheet)
  const t = useMobileTranslation()
  const [node, setNode] = useState<HostInstance | null>(null)
  const cover = useMobileChatFileCover(client, path, revision, node)
  const coverUri = cover ? mobileChatFileCoverUri(cover) : undefined
  const media = useInlineMedia({
    client,
    path,
    kind: 'video',
    onProblem
  })
  const { mediaRef, pressed, ready, waiting, transfer, press, blocked } = media
  const [measured, setMeasured] = useState(() => known.get(path)?.ratio ?? null)
  const [ownFullScreen, setOwnFullScreen] = useState(true)
  const ratio =
    measured ?? (cover?.cover ? cover.cover.width / cover.cover.height : undefined) ?? 16 / 9
  const onMetadata = useCallback(
    (media: HTMLMediaElement) => {
      if (!(media instanceof HTMLVideoElement)) {
        return
      }
      const measure = (): void => {
        if (media.videoWidth > 0) {
          const next = media.videoWidth / media.videoHeight
          remember(path, { ratio: next })
          setMeasured(next)
        }
      }
      measure()
      // WebKit learns a stream's picture size only after its metadata.
      media.onresize = measure
      const at = known.get(path)?.time ?? 0
      if (at > 0 && at < media.duration) {
        media.currentTime = at
      }
      setOwnFullScreen(
        document.fullscreenEnabled || Reflect.get(media, 'webkitSupportsFullscreen') === true
      )
    },
    [path]
  )
  const name = chatFileBaseName(path)
  const { stem, extension } = splitChatFileName(name)
  const shown = pressed && ready
  return (
    <View ref={setNode} style={styles.container} testID="chat-inline-video">
      <View
        style={[
          styles.frame,
          !coverUri && !shown && styles.plain,
          { aspectRatio: ratio },
          ratio > 1 ? styles.landscape : { width: PORTRAIT_VIDEO_MAX_HEIGHT * ratio }
        ]}
      >
        <MobileMediaPlayback
          {...media.playback}
          title={name}
          inline={{
            mediaRef,
            controls: Boolean(shown),
            onMetadata,
            onFailure: onProblem,
            onBlocked: media.onBlocked,
            onPlayingChange: media.onPlayingChange,
            onTime: (playing) => remember(path, { time: playing.ended ? 0 : playing.currentTime })
          }}
        />
        {shown ? null : (
          <>
            {coverUri ? (
              <Image source={{ uri: coverUri }} style={styles.cover} resizeMode="cover" />
            ) : null}
            <Pressable
              style={styles.play}
              disabled={waiting}
              accessibilityRole="button"
              accessibilityLabel={`${t('chat.botFile.playVideo', 'Play')}: ${name}`}
              accessibilityState={{ busy: waiting }}
              onPress={press}
            >
              <View style={styles.disc}>
                {waiting ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Play size={24} color="#ffffff" fill="#ffffff" />
                )}
              </View>
              {waiting && transfer ? (
                <View style={styles.transfer}>
                  <TransferLine {...transfer} align="center" style={styles.transferText} />
                </View>
              ) : null}
            </Pressable>
            {cover?.durationSec ? (
              <Text style={styles.length} pointerEvents="none">
                {mediaClock(cover.durationSec)}
              </Text>
            ) : null}
          </>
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
          {tools.map((tool) => (
            <OverlayButton key={tool.label} action={tool} name={name} />
          ))}
        </View>
      </View>
      <View style={styles.caption}>
        <Text style={[styles.captionText, styles.stem]} numberOfLines={1}>
          {stem}
        </Text>
        <Text style={styles.captionText}>{extension}</Text>
        {captionTransfer ? (
          <View style={styles.meta}>
            <TransferLine {...captionTransfer} style={styles.captionText} />
          </View>
        ) : (
          <Text
            style={[styles.captionText, styles.meta]}
            numberOfLines={1}
            accessibilityLiveRegion="polite"
          >
            {caption}
          </Text>
        )}
      </View>
      {blocked ? (
        <Text style={styles.captionText} accessibilityLiveRegion="polite">
          {blocked}
        </Text>
      ) : null}
    </View>
  )
}

function OverlayButton({
  action,
  name
}: {
  action: MobileChatFileTool
  name: string
}): React.JSX.Element {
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
