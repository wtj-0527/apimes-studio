import {
  ChevronRight,
  Ellipsis,
  Laptop,
  Monitor,
  Server,
  type AppIcon
} from '../components/icons/app-icons'
import { Pressable, Text, View } from 'react-native'
import type { Translate } from '../i18n/mobile-i18n'
import { useMobileTranslation, useMobileUiLocale } from '../i18n/use-mobile-translation'
import { statusDotColor } from '../components/feedback/StatusDot'
import {
  type ConnectionVerdict,
  isComputerOff,
  verdictLabelBesideName,
  isPairingGone
} from '../transport/connection/connection-health'
import { mobileConnectionPathAccessibilityLabel } from '../transport/connection/mobile-connection-path-label'
import { useHostDisplay } from '../host-descriptors/use-host-display'
import type { MobileConnectionPath } from '../transport/connection/stable-logical-rpc-client'
import type { ConnectionState } from '../transport/connection/connection-state'
import type { HostCatalogEntry, HostProfile } from '../host-catalog/host-profile'
import { pressedStyle } from '../theme/mobile-theme'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import {
  homeHostWorktreeSummary,
  type HostWorktreeInfo
} from '../worktree/catalog/home-worktree-info'
import { homeListStylesSheet as stylesSheet } from './home-list-styles'
import { useThemedStyles } from '../theme/themed-styles'
import { LIST_LEADING_SLOT, LIST_ROW_PADDING } from '../components/list/ListGroup'
import { useEffect, useState } from 'react'
import { TRIAL_WARNING_MS } from '../../../src/shared/bots/connector-access'
import { useHostDescriptor } from '../host-descriptors/host-descriptor-store'
import { CountBadge } from '../components/feedback/CountBadge'
import { pairingCredentialVerdict } from './home-host-connection-projection'
import { connectedRouteLabel } from '../components/host-connection/route-status-label'
import { RouteBadge } from '../components/host-connection/RouteBadge'
import { currentPath } from '../transport/connection/connection-route-status'

// Every part begins with a separator, and the clipped left margin hides it at the start of a line.
const SEPARATOR_WIDTH = 12
const routeLine = { overflow: 'hidden' } as const
const routeLineParts = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  marginLeft: -SEPARATOR_WIDTH
} as const
const routeLinePart = { flexDirection: 'row', maxWidth: '100%' } as const
const separatorText = { width: SEPARATOR_WIDTH, flexShrink: 0, textAlign: 'center' } as const
const routeLineText = { flexShrink: 1 } as const

const MACHINE_GLYPHS: Record<'laptop' | 'desktop' | 'server', AppIcon> = {
  laptop: Laptop,
  desktop: Monitor,
  server: Server
}

/** The computer's own glyph (laptop, desktop or server); a desktop when it hasn't said. */
export function MachineGlyph({
  kind,
  ...icon
}: {
  kind: keyof typeof MACHINE_GLYPHS | null
  size: number
  color: string
  strokeWidth?: number
}) {
  const Glyph = kind ? MACHINE_GLYPHS[kind] : Monitor
  return <Glyph {...icon} />
}

const PROBLEM_VERDICTS: ReadonlySet<ConnectionVerdict['kind']> = new Set([
  'warning',
  'unreachable',
  'auth-failed'
])

function worktreeSummaries(info: HostWorktreeInfo | undefined, t: Translate) {
  const visual = homeHostWorktreeSummary(info, t)
  const accessibility =
    info && info.activeCount > 0 && (!info.catalogUnavailable || info.staleCounts)
      ? t(
          'components.hostCard.worktreeAccessibilitySummary',
          '{{summary}}, {{activeCount}} active',
          {
            summary: homeHostWorktreeSummary({ ...info, activeCount: 0 }, t),
            activeCount: info.activeCount
          }
        )
      : visual
  return { visual, accessibility }
}

export function MobileHomeDesktopRow(props: {
  feed?: boolean
  host: HostProfile | HostCatalogEntry
  credentialStatus?: HostCatalogEntry['credentialStatus']
  state: ConnectionState
  verdict: ConnectionVerdict
  path: MobileConnectionPath
  // The row owns fresh/stale/unavailable wording so callers cannot hide retained counts again (STA-3123).
  worktreeInfo?: HostWorktreeInfo
  /** Agents on this computer waiting on the user. */
  needsYou: number
  onPress: () => void
  onLongPress: () => void
  /** Draws ⋯ for the long press's actions in place of the chevron. */
  showsActions?: boolean
}) {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const locale = useMobileUiLocale()
  const descriptor = useHostDescriptor(props.host.id)
  const end = descriptor ? descriptor.relayTrialEndsAt : props.host.relayTrialEndsAt
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    if (!end || end <= Date.now()) {
      return
    }
    const timer = setInterval(() => tick(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [end])
  const remaining = end ? end - now : Infinity
  const trial =
    end &&
    remaining <= TRIAL_WARNING_MS &&
    remaining > 0 &&
    !('relay' in props.verdict && props.verdict.relay === 'plan-required')
      ? t('apimes.relayPlan.trialEnding', 'Your Relay free trial ends on {{date}}.', {
          date: new Date(end).toLocaleDateString(locale, {
            year: 'numeric',
            month: 'long',
            day: 'numeric'
          })
        })
      : null
  const credentialUnavailable = props.credentialStatus === 'temporarily-unavailable'
  const credentialMissing = props.credentialStatus === 'missing'
  // No Relay is no evidence of an old desktop: current desktops make LAN-only pairings that never gain it.
  // Its why lives in the long-press sheet; the row says it in three words.
  // A Tailscale address keeps its "check Tailscale" hint: it may reach from anywhere.
  const sameNetworkOnly =
    props.verdict.kind === 'unreachable' &&
    !isPairingGone(props.verdict) &&
    !props.verdict.hint &&
    !props.host.relay &&
    !credentialMissing &&
    props.credentialStatus !== 'temporarily-unavailable'
  const connected = props.state === 'connected' && !credentialUnavailable && !credentialMissing
  const credentialVerdict = pairingCredentialVerdict(props.credentialStatus, t)
  const statusLabel = credentialVerdict
    ? credentialVerdict.label
    : sameNetworkOnly
      ? t('components.hostCard.offlineSameWifiOnly', 'Offline · same Wi-Fi only')
      : verdictLabelBesideName(props.verdict, t)
  const statusVerdict = credentialVerdict ?? props.verdict
  const dotColor = statusDotColor(colors, props.state, statusVerdict)
  // The words take the dot's severity, so an amber warning never reads red.
  const statusColor =
    PROBLEM_VERDICTS.has(statusVerdict.kind) && !isComputerOff(statusVerdict)
      ? dotColor
      : colors.textMuted
  const worktreeSummary = worktreeSummaries(props.worktreeInfo, t)
  const display = useHostDisplay(props.host)
  // On the status line itself, so a problem stays one line.
  const tapHint = credentialUnavailable
    ? t('components.hostCard.tapToRetry', 'Tap to retry')
    : isPairingGone(statusVerdict)
      ? t('components.hostCard.tapToPair', 'Tap to pair')
      : null
  // A relayed server whose rows can't be sent in one reply: its agents aren't listed, so say why.
  const tooLarge = (connected ? (props.worktreeInfo?.tooLargeHosts ?? []) : []).map((server) => ({
    key: server.hostId,
    text: t('components.hostCard.serverTooLarge', '{{name}}: too many workspaces to list', {
      name: server.label
    })
  }))
  // Keyed by what each line is about, so two servers sharing a label never collide.
  const details = [...(trial ? [{ key: trial, text: trial }] : []), ...tooLarge]
  const statusLine = connected && worktreeSummary.visual ? worktreeSummary.visual : statusLabel
  const needsYou = connected ? props.needsYou : 0
  const needsYouLabel =
    needsYou > 0
      ? needsYou === 1
        ? t('components.hostCard.needsYou_one', '{{count}} needs you', { count: needsYou })
        : t('components.hostCard.needsYou_other', '{{count}} need you', { count: needsYou })
      : null
  const accessibilityLabel = [
    t('components.hostCard.openHost', 'Open {{title}}', { title: display.title }),
    display.machineLine ?? display.descriptorLine,
    statusLabel,
    tapHint,
    connected ? mobileConnectionPathAccessibilityLabel(props.path, t) : null,
    connected ? worktreeSummary.accessibility : null,
    needsYouLabel,
    ...details.map((line) => line.text)
  ]
    .filter(Boolean)
    .join(', ')
  const optionsLabel = t('components.hostCard.hostActions', 'Actions for {{title}}', {
    title: display.title
  })

  const row = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityActions={[{ name: 'longpress', label: optionsLabel }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'longpress') {
          props.onLongPress()
        }
      }}
      style={({ pressed }) => [
        styles.row,
        props.showsActions && styles.rowBesideActions,
        pressed && styles.rowPressed
      ]}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      delayLongPress={400}
    >
      {props.feed ? (
        <View style={{ alignSelf: 'center', alignItems: 'center', width: LIST_LEADING_SLOT }}>
          <MachineGlyph
            kind={descriptor?.machine?.kind ?? props.host.lastKnownHostMachine?.kind ?? null}
            size={21}
            color={connected ? colors.textPrimary : dotColor}
          />
        </View>
      ) : (
        <View style={styles.status}>
          <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
        </View>
      )}
      <View style={[styles.text, props.feed && { paddingRight: LIST_ROW_PADDING }]}>
        <Text style={styles.title} numberOfLines={1}>
          {display.title}
        </Text>
        {/* What does not fit beside the route takes the next line, so none of it is cut short. */}
        {connected && props.feed ? (
          <Text style={styles.subtitle} numberOfLines={1}>
            {connectedRouteLabel(props.path, t, statusLabel)}
          </Text>
        ) : connected ? (
          <View style={routeLine}>
            <View style={routeLineParts}>
              <View style={routeLinePart}>
                <Text style={[styles.subtitle, separatorText]}>·</Text>
                <RouteBadge status={currentPath('connected', props.path)} />
              </View>
              {[statusLine, display.machineLine].filter(Boolean).map((part) => (
                <View key={part} style={routeLinePart}>
                  <Text style={[styles.subtitle, separatorText]}>·</Text>
                  <Text style={[styles.subtitle, routeLineText]}>{part}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : (
          <Text style={styles.subtitle} numberOfLines={1}>
            <Text style={{ color: statusColor }}>{statusLine}</Text>
            {tapHint
              ? ` · ${tapHint}`
              : !props.feed && display.machineLine
                ? ` · ${display.machineLine}`
                : ''}
          </Text>
        )}
        {details.map((line) => (
          <Text key={line.key} style={styles.detail} numberOfLines={3}>
            {line.text}
          </Text>
        ))}
      </View>
      {!props.feed ? (
        <View style={[styles.trailing, props.showsActions && styles.trailingBesideActions]}>
          <CountBadge count={needsYou} />
          {props.showsActions ? null : (
            <ChevronRight size={15} color={colors.textMuted} strokeWidth={2.2} />
          )}
        </View>
      ) : null}
    </Pressable>
  )
  return props.showsActions ? (
    <View style={styles.rowWithActions}>
      {row}
      <ComputerActionsButton title={display.title} onPress={props.onLongPress} />
    </View>
  ) : (
    row
  )
}

/** A computer's ⋯, as on a chat's file cards; beside its row rather than in it, so neither takes the other's tap. */
function ComputerActionsButton(props: { title: string; onPress: () => void }) {
  const styles = useThemedStyles(stylesSheet)
  const colors = useMobileColors()
  const t = useMobileTranslation()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t('home.computers.actions', 'Computer actions')}: ${props.title}`}
      style={({ pressed }) => [styles.rowActions, pressed && pressedStyle]}
      onPress={props.onPress}
    >
      <Ellipsis size={20} color={colors.textSecondary} strokeWidth={2} />
    </Pressable>
  )
}
