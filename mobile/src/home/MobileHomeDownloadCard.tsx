import { createElement, useSyncExternalStore } from 'react'
import { Pressable, Text, View } from 'react-native'
import { formatDownloadAmount } from '../../../src/shared/attachment-text/download-progress'
import { Play, X } from '../components/icons/app-icons'
import { mobileFileTypeIcon } from '../files/attachments/mobile-file-type-icon'
import { recomputeOn } from '../hooks/recompute-on'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import {
  cancelDownload,
  currentDownload,
  downloadCount,
  resumeDownload
} from '../platform/downloads/downloads'
import { snapshot, subscribe } from '../platform/downloads/download-events'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { homeCardStyles } from './home-card-styles'

export function MobileHomeDownloadCard() {
  const version = useSyncExternalStore(subscribe, snapshot)
  const task = recomputeOn([version], () => {
    const current = currentDownload()
    return current ? { ...current, remaining: downloadCount() - 1 } : null
  })
  if (!task) {
    return null
  }
  return (
    <DownloadCard
      name={task.name}
      progress={task.progress}
      waiting={task.waiting}
      paused={task.paused || task.fallback}
      changed={task.changed}
      remaining={task.remaining}
      resume={() => resumeDownload(task.key)}
      cancel={() => cancelDownload(task.key)}
    />
  )
}

type CardProps = {
  name: string
  progress?: { bytes: number; total: number }
  waiting?: boolean
  paused?: boolean
  changed?: boolean
  remaining: number
  resume: () => void
  cancel: () => void
}
export function DownloadCard({
  name,
  progress,
  waiting,
  paused,
  changed,
  remaining,
  resume,
  cancel
}: CardProps) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(homeCardStyles)
  const bar = useThemedStyles(progressStyles)
  const percent = progress?.total ? Math.floor((100 * progress.bytes) / progress.total) : 0
  const amount = progress && formatDownloadAmount(progress.bytes, progress.total)
  const detail = paused
    ? t('downloads.paused', 'Paused')
    : waiting
      ? t('downloads.waiting', 'Waiting for connection')
      : changed
        ? t('downloads.changed', 'File changed. Restarted from the beginning.')
        : amount && progress?.total
          ? `${amount.bytes} / ${amount.total} · ${percent}%`
          : t('chat.botFile.starting', 'Starting download…')
  const more = remaining ? t('downloads.queued', '{{remaining}} more waiting', { remaining }) : null
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        {createElement(mobileFileTypeIcon(name), { size: 18, color: colors.accentBlue })}
        <Text style={styles.title} numberOfLines={1}>
          {name}
        </Text>
        {paused ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('downloads.resume', 'Resume')}
            hitSlop={6}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
            onPress={resume}
          >
            <Play size={17} color={colors.accentBlue} />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('chat.botFile.cancel', 'Cancel download')}
          hitSlop={6}
          style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          onPress={cancel}
        >
          <X size={17} color={colors.textMuted} />
        </Pressable>
      </View>
      <Text style={styles.more}>{more ? `${detail} · ${more}` : detail}</Text>
      <View
        style={bar.track}
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: 100, now: percent }}
      >
        <View style={[bar.fill, { width: `${percent}%` }]} />
      </View>
    </View>
  )
}
const progressStyles = themedStyleSheet((colors) => ({
  track: { height: 2, backgroundColor: colors.separator },
  fill: { height: 2, backgroundColor: colors.accentBlue }
}))
