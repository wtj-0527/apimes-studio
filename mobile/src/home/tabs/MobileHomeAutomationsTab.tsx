import { CalendarClock } from '../../components/icons/app-icons'
import { Fragment, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Animated as ScrollAnimated, View, Text } from 'react-native'
import Animated from 'react-native-reanimated'
import { FadeIn } from 'react-native-reanimated'
import { toAutomationOwnerPrecondition } from '../../../../src/shared/automations/ownership/automation-owner-precondition'
import {
  automationErrorMessage,
  automationOutcomeUnknownMessage
} from '../../automations/automation-error'
import { automationUpdateWrite } from '../../automations/automation-operations'
import type { MobileAutomationRow } from '../../automations/automation-reply-schema'
import type { AutomationsPageOptions } from '../../automations/use-open-mobile-automations'
import { useAutomationCatalog } from '../../automations/use-automation-catalog'
import { useAutomationRuns } from '../../automations/use-automation-runs'
import { useAutomationProjectNames } from '../../automations/use-automation-project-names'
import { automationsEmptyMessage, automationsEmptyTitle } from '../../automations/AutomationList'
import { describeLoadError } from '../../components/feedback/load-error-description'
import { MobileStateView } from '../../components/feedback/MobileStateView'
import { useNow } from '../../hooks/use-now'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { useReduceMotion } from '../../platform/accessibility/use-reduced-motion'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useHostClient } from '../../transport/connection/host-client-hooks'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { HostProfile } from '../../host-catalog/host-profile'
import { useHostDisplay } from '../../host-descriptors/use-host-display'
import { homeListStylesSheet } from '../home-list-styles'
import { MobileHomeSectionHeading } from '../MobileHomeSectionHeading'
import { MobileHomeAutomationRow, MobileHomeAutomationRunRow } from './MobileHomeAutomationRows'
import {
  MobileHomeTabHeader,
  useMobileHomeTabTitle,
  MobileHomeTabTitle
} from './MobileHomeTabHeader'
import { HostUpdateNotice } from '../../host-update-notice/HostUpdateNotice'
import { useListedAutomationRows } from '../../automations/listed-automation-rows'
import { useHomeScopeHostId } from '../scope/HomeComputerChrome'

const RECENT_RUN_LIMIT = 5
const UPDATE_OPTIONS = { failWhenDisconnected: true }
type AutomationCatalog = ReturnType<typeof useAutomationCatalog>

/** Each computer's automations and recent runs, or the one Home is scoped to; managing them happens on the Automations page. */
export function MobileHomeAutomationsTab(props: {
  active: boolean
  screenFocused: boolean
  hosts: readonly HostProfile[]
  hostStates: Record<string, ConnectionState>
  hostCatalogLoaded: boolean
  bottomInset: number
  onOpenAutomations: (hostId: string, options: AutomationsPageOptions) => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const scopedId = useHomeScopeHostId()
  const shown = scopedId ? props.hosts.filter((host) => host.id === scopedId) : props.hosts
  const tabTitle = useMobileHomeTabTitle()
  return (
    <>
      <MobileHomeTabHeader tabTitle={tabTitle} />
      <ScrollAnimated.ScrollView
        {...tabTitle.scrollProps}
        contentContainerStyle={[
          { paddingBottom: props.bottomInset },
          isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
        ]}
        showsVerticalScrollIndicator={false}
      >
        <MobileHomeTabTitle />
        <View style={styles.content}>
          {!props.hostCatalogLoaded ? (
            <MobileStateView
              loading
              title={t('home.automationsTab.loading', 'Loading automations…')}
            />
          ) : shown.length === 0 ? (
            <AutomationsEmpty
              title={t('home.automationsTab.emptyTitle', 'Schedule agent work')}
              message={t(
                'home.automationsTab.pairComputer',
                'Pair a computer to view and run automations.'
              )}
            />
          ) : shown.length === 1 && shown[0] ? (
            <HostAutomations
              key={shown[0].id}
              active={props.active}
              screenFocused={props.screenFocused}
              host={shown[0]}
              state={props.hostStates[shown[0].id]}
              onOpen={(options) => props.onOpenAutomations(shown[0]!.id, options)}
            />
          ) : (
            shown.map((host) => (
              <HostAutomationsSection
                key={host.id}
                active={props.active}
                screenFocused={props.screenFocused}
                host={host}
                state={props.hostStates[host.id]}
                onOpen={(options) => props.onOpenAutomations(host.id, options)}
              />
            ))
          )}
        </View>
      </ScrollAnimated.ScrollView>
    </>
  )
}

/** One computer's automations under its name, among the others. */
function HostAutomationsSection(props: {
  active: boolean
  screenFocused: boolean
  host: HostProfile
  state: ConnectionState | undefined
  onOpen: (options: AutomationsPageOptions) => void
}) {
  const desktop = useHostDisplay(props.host).title
  return (
    <View>
      <MobileHomeSectionHeading title={desktop} first={false} />
      <HostAutomations {...props} compact />
    </View>
  )
}

function HostAutomations(props: {
  active: boolean
  screenFocused: boolean
  host: HostProfile
  state: ConnectionState | undefined
  onOpen: (options: AutomationsPageOptions) => void
  /** Among other computers: a short line instead of a whole-screen state, and no recent runs. */
  compact?: boolean
}) {
  const list = useThemedStyles(homeListStylesSheet)
  const t = useMobileTranslation()
  const desktop = useHostDisplay(props.host).title
  const { client } = useHostClient(props.host.id, { passive: true })
  // Only opening the tab counts as a tap; coming back to Home from a page does not.
  const tap = props.active ? '' : null
  const catalog = useAutomationCatalog(props.host.id, client, undefined, {
    reading: props.active && props.screenFocused,
    tap
  })
  const history = useAutomationRuns(
    client,
    null,
    catalog.revision,
    catalog.connected && props.active,
    undefined,
    true,
    tap
  )
  const enabled = useOptimisticEnabled(catalog)
  const reducedMotion = useReduceMotion()
  const now = useNow(60_000, props.active)
  const rows = useListedAutomationRows(catalog.rows, now)
  const projectName = useAutomationProjectNames(props.host.id, client, true, props.active)
  const emptyTitle = t('home.automationsTab.emptyTitle', 'Schedule agent work')

  if (!catalog.loaded) {
    // The catalog reports an old desktop's missing automation methods with this sentence.
    if (catalog.error && catalog.hostOutdated) {
      return (
        <HostUpdateNotice
          hostId={props.host.id}
          hostName={desktop}
          variant={props.compact ? 'row' : 'screen'}
          feature={t('home.automationsTab.needsNewerOrca', 'Automations need a newer version.')}
        />
      )
    }
    if (props.state !== 'connected') {
      return (
        <AutomationsEmpty
          compact={props.compact}
          title={emptyTitle}
          message={t(
            'home.automationsTab.connectDesktop',
            'Connect {{desktop}} to view and run automations.',
            { desktop }
          )}
        />
      )
    }
    if (catalog.error) {
      return (
        <AutomationsEmpty
          compact={props.compact}
          title={emptyTitle}
          message={describeLoadError(catalog.error, t).message}
          onRetry={catalog.connected ? () => void catalog.refresh(true) : undefined}
        />
      )
    }
    return props.compact ? (
      <AutomationsEmpty
        compact
        message={t('home.automationsTab.loading', 'Loading automations…')}
      />
    ) : (
      <MobileStateView loading title={t('home.automationsTab.loading', 'Loading automations…')} />
    )
  }
  const runs = props.compact ? [] : history.runs.slice(0, RECENT_RUN_LIMIT)
  if (rows.length === 0 && runs.length === 0) {
    return (
      <AutomationsEmpty
        compact={props.compact}
        title={automationsEmptyTitle(t)}
        message={automationsEmptyMessage(t)}
      />
    )
  }
  return (
    <Animated.View entering={reducedMotion ? undefined : FadeIn.duration(180)}>
      {props.compact || !rows.length ? null : (
        <MobileHomeSectionHeading
          title={t('home.automationsTab.scheduled', 'Scheduled')}
          count={rows.length}
          first={false}
        />
      )}
      {rows.length > 0 ? (
        <View style={list.group}>
          {rows.map((row, index) => (
            <Fragment key={row.automation.id}>
              {index > 0 ? <View style={[list.separator, list.fullSeparator]} /> : null}
              <MobileHomeAutomationRow
                row={row}
                project={projectName(row.automation)}
                enabled={enabled.valueOf(row)}
                disabled={!catalog.connected}
                onToggle={enabled.toggle}
                onOpen={() => props.onOpen({ automation: row.automation.id })}
              />
            </Fragment>
          ))}
        </View>
      ) : null}
      {runs.length > 0 ? (
        <>
          <MobileHomeSectionHeading
            title={t('automations.mobile.recentRuns', 'Recent runs')}
            aside={t('automations.mobile.allRuns', 'All runs')}
            onAsidePress={() => props.onOpen({ runs: true })}
            first={false}
          />
          <View style={list.group}>
            {runs.map((run, index) => (
              <Fragment key={run.id}>
                {index > 0 ? <View style={list.separator} /> : null}
                <MobileHomeAutomationRunRow
                  run={run}
                  now={now}
                  onOpen={() => props.onOpen({ automation: run.automationId, run: run.id })}
                />
              </Fragment>
            ))}
          </View>
        </>
      ) : null}
    </Animated.View>
  )
}

// The switch shows the requested value until the host answers; a refused write falls back to the host's.
function useOptimisticEnabled(catalog: AutomationCatalog) {
  const t = useMobileTranslation()
  const [requested, setRequested] = useState<ReadonlyMap<string, boolean>>(new Map())
  async function toggle(row: MobileAutomationRow, value: boolean) {
    const id = row.automation.id
    setRequested((previous) => new Map(previous).set(id, value))
    const outcome: { attempted: boolean; saved: boolean; failure: unknown } = {
      attempted: false,
      saved: false,
      failure: null
    }
    await catalog.perform(
      id,
      async (client) => {
        outcome.attempted = true
        try {
          return automationUpdateWrite.interpret(
            await automationUpdateWrite.request(
              client,
              {
                id,
                updates: { enabled: value },
                expectedOwner: toAutomationOwnerPrecondition(row.item.selector)
              },
              UPDATE_OPTIONS
            )
          )
        } catch (failure) {
          outcome.failure = failure
          throw failure
        }
      },
      ({ automation }) => {
        outcome.saved = true
        catalog.setRows((previous) =>
          previous.map((entry) => (entry.automation.id === id ? { ...entry, automation } : entry))
        )
      }
    )
    setRequested((previous) => {
      const next = new Map(previous)
      next.delete(id)
      return next
    })
    if (outcome.attempted && !outcome.saved) {
      // The alert carries the failure, so the catalog need not keep it.
      catalog.setError(null)
      Alert.alert(
        t('home.automationsTab.toggleFailed', 'Couldn’t update {{name}}', {
          name: row.automation.name
        }),
        outcome.failure === null
          ? automationOutcomeUnknownMessage(t)
          : automationErrorMessage(outcome.failure, t)
      )
    }
  }
  const toggleRef = useRef(toggle)
  useLayoutEffect(() => {
    toggleRef.current = toggle
  })
  const stableToggle = useCallback((row: MobileAutomationRow, value: boolean) => {
    void toggleRef.current(row, value)
  }, [])
  return {
    valueOf: (row: MobileAutomationRow) =>
      requested.get(row.automation.id) ?? row.automation.enabled,
    toggle: stableToggle
  }
}

function AutomationsEmpty(props: {
  title?: string
  message: string
  compact?: boolean
  onRetry?: () => void
}) {
  const t = useMobileTranslation()
  const list = useThemedStyles(homeListStylesSheet)
  const styles = useThemedStyles(stylesSheet)
  if (props.compact) {
    return (
      <View style={list.group}>
        <Text style={[list.detail, styles.note]}>{props.message}</Text>
      </View>
    )
  }
  return (
    <MobileStateView
      icon={CalendarClock}
      title={props.title ?? ''}
      message={props.message}
      action={props.onRetry && { label: t('common.retry', 'Retry'), onPress: props.onRetry }}
    />
  )
}

const stylesSheet = themedStyleSheet(() => ({
  content: { paddingHorizontal: spacing.lg },
  note: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md }
}))
