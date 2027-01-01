import { Text, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import type { OutputVolume, VolumeChange } from '../../../../src/shared/diagnostics/output-volume'
import { MobileSlider } from '../../components/controls/MobileSlider'
import { VolumeHigh, VolumeOff } from '../../components/icons/app-icons'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { spacing } from '../../theme/mobile-theme'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { homeListStylesSheet } from '../home-list-styles'
import { MobileHomeSectionHeading } from '../MobileHomeSectionHeading'
import { mobileHomeUsageStylesSheet } from './mobile-home-usage-styles'
import type { Sample, Failure } from './computer-monitor'

function Trend({ samples, cpu }: { samples: Sample[]; cpu: boolean }) {
  const colors = useMobileColors()
  const now = samples.at(-1)?.at ?? 0
  let path = ''
  let last = 0
  for (const sample of samples) {
    const value = cpu ? sample.cpu : (100 * sample.usedMemory) / sample.totalMemory
    if (value === null) {
      last = 0
      continue
    }
    const x = 150 - (now - sample.at) / 2000
    const y = 49 - Math.min(100, Math.max(0, value)) * 0.47
    const command = sample.start || !last || sample.at - last > 11000 ? 'M' : 'L'
    path += `${command}${x.toFixed(1)} ${y.toFixed(1)}${command === 'M' ? 'l0 0' : ''}`
    last = sample.at
  }
  return (
    <Svg width="100%" height={52} viewBox="0 0 150 52" preserveAspectRatio="none">
      <Path d="M0 51H150" stroke={colors.separator} />
      {path ? (
        <Path
          d={path}
          fill="none"
          stroke={cpu ? colors.accentBlue : colors.agentDone}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      ) : null}
    </Svg>
  )
}

export function ComputerMeters({
  samples,
  failure,
  connected,
  volume,
  change
}: {
  samples: Sample[]
  failure?: Failure
  connected: boolean
  volume?: OutputVolume | Failure
  change: (patch: VolumeChange, final: boolean) => void
}) {
  const t = useMobileTranslation()
  const list = useThemedStyles(homeListStylesSheet)
  const styles = useThemedStyles(mobileHomeUsageStylesSheet)
  const colors = useMobileColors()
  const load = samples.at(-1)
  const disk = load?.disk
  const offline = t('computerMeters.offline', 'Offline')
  const update = t('computerMeters.update', 'Update the desktop app')
  const failed = t('computerMeters.failed', 'Temporarily unavailable')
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
        {status ? <Text style={styles.cardSubtitle}>{status}</Text> : null}
        {load || !status ? (
          <>
            <View style={{ flexDirection: 'row', gap: spacing.lg }}>
              {[true, false].map((cpu) => (
                <View key={String(cpu)} accessible style={{ flex: 1, gap: spacing.xs }}>
                  <Text style={styles.meterLabelWide}>
                    {cpu ? t('computerMeters.cpu', 'CPU') : t('computerMeters.memory', 'Memory')}
                  </Text>
                  <Text style={[styles.cardTitle, { flexGrow: 1 }]}>
                    {!load
                      ? '—'
                      : cpu
                        ? load.cpu === null
                          ? '—'
                          : `${Math.round(load.cpu)}%`
                        : t('computerMeters.memoryGB', '{{used}} / {{total}} GB', {
                            used: (load.usedMemory / 2 ** 30).toFixed(1),
                            total: Number((load.totalMemory / 2 ** 30).toFixed(1))
                          })}
                  </Text>
                  <Trend samples={samples} cpu={cpu} />
                </View>
              ))}
            </View>
            {disk ? (
              <View accessible style={{ gap: spacing.sm }}>
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    columnGap: spacing.sm
                  }}
                >
                  <Text style={styles.meterLabelWide}>{t('computerMeters.disk', 'Disk')}</Text>
                  <Text style={styles.meterLabelWide}>
                    {t('computerMeters.free', '{{free}} / {{total}} GB free', {
                      free: Number((disk.free / 1e9).toFixed(1)),
                      total: Math.round(disk.total / 1e9)
                    })}
                  </Text>
                </View>
                <View style={styles.meterTrackRow}>
                  <View style={styles.track}>
                    <View
                      style={[
                        styles.fill,
                        {
                          width: `${Math.max(0, 100 - (100 * disk.free) / disk.total)}%`,
                          backgroundColor: colors.accentBlue
                        }
                      ]}
                    />
                  </View>
                </View>
              </View>
            ) : null}
          </>
        ) : null}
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
