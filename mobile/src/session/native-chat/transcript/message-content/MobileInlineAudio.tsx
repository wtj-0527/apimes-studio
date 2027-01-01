import { useState } from 'react'
import { ActivityIndicator, Pressable, Text, View, type HostInstance } from 'react-native'
import { mediaClock } from '../../../../../../src/shared/media-playback/media-clock'
import { MobileSlider } from '../../../../components/controls/MobileSlider'
import { Pause, Play } from '../../../../components/icons/app-icons'
import { useMobileChatFileCover } from '../../../../files/chat-files/use-mobile-chat-file-cover'
import { MobileMediaPlayback } from '../../../../files/media/MobileMediaPlayback'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { pressedStyle } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import {
  MobileChatFileNameLines,
  MobileChatFileProgress,
  MobileChatFileTools
} from './MobileChatFileCardParts'
import { stylesSheet } from './mobile-bot-file-card-styles'
import { useInlineMedia } from './use-inline-media'
import type { MobileChatFileCardControls } from './use-mobile-chat-file-card'

/** A recording played on its card: Play, then where it is. */
export function MobileInlineAudio({
  client,
  path,
  controls,
  onProblem
}: {
  client: RpcClient
  path: string
  controls: MobileChatFileCardControls
  onProblem: (reason: string) => void
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const { name, failed } = controls
  const [node, setNode] = useState<HostInstance | null>(null)
  const known = useMobileChatFileCover(client, path, controls.revision, node)?.durationSec
  const media = useInlineMedia({
    client,
    path,
    kind: 'audio',
    onProblem
  })
  const { mediaRef, pressed, waiting, percent, press, blocked } = media
  const [sounding, setSounding] = useState(false)
  // Released on leaving the chat, a player never reports that it paused.
  const playing = pressed && sounding
  const [time, setTime] = useState(0)
  const [measured, setMeasured] = useState(0)
  const duration = measured || known || 0
  const label = playing ? t('chat.botFile.pause', 'Pause') : t('chat.botFile.playVideo', 'Play')
  const loading = !waiting
    ? null
    : percent === null
      ? t('common.loading', 'Loading…')
      : t('chat.botFile.loadingPercent', 'Loading {{percent}}%', { percent })
  const seek = (to: number): void => {
    if (mediaRef.current) {
      mediaRef.current.currentTime = to
      setTime(to)
    }
  }
  return (
    <View
      ref={setNode}
      testID="chat-inline-audio"
      style={[styles.card, failed && { borderColor: colors.statusRed }]}
    >
      <MobileMediaPlayback
        {...media.playback}
        title={name}
        inline={{
          mediaRef,
          controls: false,
          onMetadata: (player) => {
            setMeasured(Number.isFinite(player.duration) ? player.duration : 0)
            // Goes on where leaving the chat stopped it.
            if (time > 0 && time < player.duration) {
              player.currentTime = time
            }
          },
          onFailure: onProblem,
          onBlocked: media.onBlocked,
          onPlayingChange: (now) => {
            setSounding(now)
            media.onPlayingChange(now)
          },
          onTime: (player) => setTime(player.currentTime)
        }}
      />
      <View style={styles.row}>
        <Pressable
          style={({ pressed: down }) => [styles.playTarget, down && pressedStyle]}
          disabled={waiting}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${name}`}
          accessibilityState={{ busy: waiting }}
          onPress={() => {
            if (playing) {
              mediaRef.current?.pause()
            } else {
              setSounding(false)
              press()
            }
          }}
        >
          <View style={styles.playDisc}>
            {waiting ? (
              <ActivityIndicator size="small" color={colors.bgBase} />
            ) : playing ? (
              <Pause size={16} color={colors.bgBase} fill={colors.bgBase} />
            ) : (
              <Play size={16} color={colors.bgBase} fill={colors.bgBase} />
            )}
          </View>
        </Pressable>
        <MobileChatFileNameLines
          controls={controls}
          fallback={loading ?? controls.size}
          hint={pressed ? undefined : t('chat.botFile.tapToPlay', 'Tap to play')}
        />
        <MobileChatFileTools tools={controls.tools} name={name} />
      </View>
      {pressed ? (
        <View style={styles.playBar}>
          <Text style={styles.clock}>{mediaClock(time)}</Text>
          <View style={styles.slider}>
            <MobileSlider
              value={Math.min(time, duration || 1)}
              min={0}
              max={duration || 1}
              step={duration > 0 && duration < 20 ? 0.1 : 1}
              disabled={measured === 0}
              onValueChange={seek}
              accessibilityLabel={t('chat.botFile.seek', 'Playback position')}
              accessibilityValueText={`${mediaClock(time)} / ${mediaClock(duration)}`}
            />
          </View>
          <Text style={styles.clock}>{duration > 0 ? mediaClock(duration) : '–:––'}</Text>
        </View>
      ) : null}
      {blocked ? (
        <Text style={[styles.note, styles.noteInside]} accessibilityLiveRegion="polite">
          {blocked}
        </Text>
      ) : null}
      <MobileChatFileProgress controls={controls} />
    </View>
  )
}
