import { useEffect, useState } from 'react'
import { Animated, Text, View } from 'react-native'
import Svg, { Circle } from 'react-native-svg'
import { useReduceMotion } from '../../platform/accessibility/use-reduced-motion'
import type { OutputVolume, VolumeChange } from '../../../../src/shared/diagnostics/output-volume'
import { MobileSlider } from '../../components/controls/MobileSlider'
import { VolumeHigh, VolumeOff } from '../../components/icons/app-icons'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { spacing, type as typography } from '../../theme/mobile-theme'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { homeListStylesSheet } from '../home-list-styles'
import { MobileHomeSectionHeading } from '../MobileHomeSectionHeading'
import { mobileHomeUsageStylesSheet } from './mobile-home-usage-styles'
import type { Sample, Failure } from './computer-monitor'

const CPU_LABEL = 'CPU'

function formatMemory(load: Sample): string {
  return `${(load.usedMemory / 2 ** 30).toFixed(1)} / ${Number((load.totalMemory / 2 ** 30).toFixed(1))} GB`
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle)
const circumference = 2 * Math.PI * 44

function UsageRing({
  label,
  value,
  detail
}: {
  label: string
  value: number | null
  detail?: string
}) {
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const reduced = useReduceMotion()
  const percent = value === null ? null : Math.round(Math.max(0, Math.min(value, 100)))
  const offset = circumference * (1 - (percent ?? 0) / 100)
  const [progress] = useState(() => new Animated.Value(offset))
  useEffect(() => {
    if (reduced || percent === null) {
      progress.setValue(offset)
      return
    }
    const animation = Animated.timing(progress, {
      toValue: offset,
      duration: 300,
      useNativeDriver: false
    })
    animation.start()
    return () => animation.stop()
  }, [offset, percent, progress, reduced])
  const used =
    percent === null ? '—' : t('chat.contextUsage.used', '{{percent}}% used', { percent })
  const tint =
    (percent ?? 0) >= 90
      ? colors.statusRed
      : (percent ?? 0) >= 80
        ? colors.statusAmber
        : colors.accentBlue
  return (
    <View
      accessible
      accessibilityLabel={[label, used, detail].filter(Boolean).join(', ')}
      style={{ flex: 1, minWidth: 0, alignItems: 'center', gap: spacing.xs }}
    >
      <View
        style={{
          width: '100%',
          maxWidth: 88,
          aspectRatio: 1,
          justifyContent: 'center',
          alignItems: 'center'
        }}
      >
        <Svg width="100%" height="100%" viewBox="0 0 100 100" style={{ position: 'absolute' }}>
          <Circle
            cx={50}
            cy={50}
            r={44}
            strokeWidth={9}
            fill="none"
            stroke={colors.translucentFill}
          />
          {percent !== null ? (
            <AnimatedCircle
              cx={50}
              cy={50}
              r={44}
              strokeWidth={9}
              fill="none"
              stroke={tint}
              transform="rotate(-90 50 50)"
              strokeDasharray={[circumference, circumference]}
              strokeDashoffset={progress}
            />
          ) : null}
        </Svg>
        <Text
          adjustsFontSizeToFit
          numberOfLines={1}
          style={{
            ...typography.detailTitle,
            maxWidth: '72%',
            color: percent === null ? colors.textSecondary : colors.textPrimary,
            fontVariant: ['tabular-nums']
          }}
        >
          {percent === null ? '—' : `${percent}%`}
        </Text>
      </View>
      <Text style={{ ...typography.sectionHeader, textAlign: 'center', color: colors.textPrimary }}>
        {label}
      </Text>
      {detail ? (
        <Text style={{ ...typography.meta, textAlign: 'center', color: colors.textSecondary }}>
          {detail}
        </Text>
      ) : null}
    </View>
  )
}

export function ComputerMeters({
  sample,
  connected,
  volume,
  change
}: {
  sample?: Sample | Failure
  connected: boolean
  volume?: OutputVolume | Failure
  change: (patch: VolumeChange, final: boolean) => void
}) {
  const t = useMobileTranslation()
  const list = useThemedStyles(homeListStylesSheet)
  const styles = useThemedStyles(mobileHomeUsageStylesSheet)
  const failure = typeof sample === 'string' ? sample : undefined
  const load = typeof sample === 'object' ? sample : undefined
  const disk = load?.disk
  const offline = t('account.computers.offline', 'Offline')
  const update = t('computerMeters.update', 'Update the desktop app')
  const failed = t('apimes.modelPicker.unavailable', 'Temporarily unavailable')
  const title = t('computerMeters.volume', 'Volume')
  const status = !connected ? offline : failure === 'update' ? update : failure ? failed : null
  const control = connected && volume && typeof volume === 'object' ? volume : null
  return (
    <>
      <MobileHomeSectionHeading
        title={t('computerMeters.title', 'Computer performance')}
        first={false}
      />
      <View style={[list.group, styles.card, { gap: spacing.md }]}>
        {status ? (
          <Text style={styles.cardSubtitle}>{status}</Text>
        ) : (
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <UsageRing label={CPU_LABEL} value={load?.cpu ?? null} />
            <UsageRing
              label={t('computerMeters.memory', 'Memory')}
              value={load ? (100 * load.usedMemory) / load.totalMemory : null}
              detail={load ? formatMemory(load) : undefined}
            />
            {disk ? (
              <UsageRing
                label={t('computerMeters.disk', 'Disk')}
                value={100 * (1 - disk.free / disk.total)}
                detail={t('computerMeters.free', '{{free}} GB free', {
                  free: Number((disk.free / 1e9).toFixed(1))
                })}
              />
            ) : null}
          </View>
        )}
      </View>
      {volume !== 'hidden' ? (
        <>
          <MobileHomeSectionHeading title={title} first={false} />
          <View style={[list.group, styles.card]}>
            {control ? (
              <View style={styles.summaryHead}>
                <NavBarButton
                  icon={control.muted ? VolumeOff : VolumeHigh}
                  accessibilityLabel={
                    control.muted
                      ? t('computerMeters.unmute', 'Unmute')
                      : t('computerMeters.mute', 'Mute')
                  }
                  onPress={() => change({ muted: !control.muted }, true)}
                />
                <View style={{ flex: 1 }}>
                  <MobileSlider
                    value={control.level}
                    min={0}
                    max={100}
                    accessibilityLabel={title}
                    accessibilityValueText={`${control.level}%`}
                    onValueChange={(level) => change({ level }, false)}
                    onSlidingComplete={(level) => change({ level }, true)}
                  />
                </View>
                <Text style={styles.meterValue}>{control.level}%</Text>
              </View>
            ) : (
              <Text style={styles.cardSubtitle}>
                {!connected
                  ? offline
                  : volume === 'update'
                    ? update
                    : volume === 'unsupported'
                      ? t(
                          'computerMeters.unsupported',
                          'This audio device doesn’t support volume control'
                        )
                      : volume === 'absent'
                        ? t('computerMeters.absent', 'No audio output device')
                        : volume === 'failed'
                          ? failed
                          : '—'}
              </Text>
            )}
          </View>
        </>
      ) : null}
    </>
  )
}
