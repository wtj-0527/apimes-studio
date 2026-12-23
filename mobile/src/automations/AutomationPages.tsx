import { AutomationList, AutomationListBar } from './AutomationList'
import { MobileStateView } from '../components/feedback/MobileStateView'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useThemedStyles } from '../theme/themed-styles'
import { automationStylesSheet } from './automation-styles'
import { automationUpdateRefusal } from './automation-error'
import { HostUpdateNotice } from '../host-update-notice/HostUpdateNotice'
import { AutomationNewButton, type AutomationHeaderBar } from './AutomationControls'
import {
  AutomationRunsBar,
  AutomationRunsView,
  type useAutomationRunFilters
} from './AutomationRunList'
import type { AutomationRunObservation } from './use-automation-runs'
import type { useAutomationCatalog } from './use-automation-catalog'
import type { useLinkedAutomationRun } from './use-full-automation-run'
import { memo, type ReactNode, type ComponentProps } from 'react'
import { OptionPager } from '../components/bottom-drawer/BottomDrawer'
import type { useAutomationPageStack } from './use-automation-page-stack'

/** The list, an automation pushed over it and a run pushed over either, as MCP's pages push. */
export function AutomationPages(props: {
  stack: Pick<
    ReturnType<typeof useAutomationPageStack>,
    'pager' | 'runPager' | 'listCovered' | 'detailCovered'
  >
  list: ReactNode
  detail: ReactNode
  run: ReactNode
}) {
  const { pager, runPager, listCovered, detailCovered } = props.stack
  return (
    <OptionPager
      pager={pager}
      fill
      main={<CoveredPage covered={listCovered}>{props.list}</CoveredPage>}
      page={
        pager.page === 'run' ? (
          props.run
        ) : pager.page === 'detail' ? (
          <OptionPager
            pager={runPager}
            fill
            main={<CoveredPage covered={detailCovered}>{props.detail}</CoveredPage>}
            page={runPager.page ? props.run : null}
          />
        ) : null
      }
    />
  )
}

// A page under a pushed one is hidden and takes no touches, so it keeps its last render instead of
// re-rendering on every catalog poll and runs read; it catches up the moment Back starts.
const CoveredPage = memo(
  function CoveredPage(props: { covered: boolean; children: ReactNode }) {
    return props.children
  },
  (previous, next) => previous.covered && next.covered
)

export function AutomationListPage(
  props: Omit<ComponentProps<typeof AutomationList>, 'rows' | 'loaded'> & {
    catalog: ReturnType<typeof useAutomationCatalog>
    header: (bar: AutomationHeaderBar) => ReactNode
    notes: ReactNode
    direct: boolean
    runsTab: boolean
    runFilters: ReturnType<typeof useAutomationRunFilters>
    history: AutomationRunObservation
    live: boolean
    onRun: (run: AutomationRunObservation['runs'][number]) => void
    linked: ReturnType<typeof useLinkedAutomationRun>
    missingAutomation: boolean
  }
) {
  const { catalog, disabled, runsTab, runFilters, history, linked } = props
  const styles = useThemedStyles(automationStylesSheet)
  const insets = useSafeAreaInsets()
  const t = useMobileTranslation()
  if (props.direct && !runsTab) {
    const unavailable = linked !== undefined || props.missingAutomation
    const title =
      linked && !linked.failure
        ? t(
            'automations.mobile.runNoLongerRetained',
            'This run is no longer in the host’s history.'
          )
        : t('automations.mobile.unavailable', 'Unavailable')
    return (
      <View style={styles.screen}>
        {props.header({})}
        <View style={styles.grouped}>
          {props.notes}
          {catalog.connected && !catalog.error ? (
            automationUpdateRefusal(linked?.failure) === 'host' ? (
              <HostUpdateNotice
                variant="screen"
                feature={t('automations.mobile.needsNewerOrca', 'Needed to run automations here')}
              />
            ) : (
              <MobileStateView
                loading={!unavailable}
                title={
                  unavailable
                    ? title
                    : t('automations.mobile.loadingAutomations', 'Loading automations…')
                }
              />
            )
          ) : null}
        </View>
      </View>
    )
  }
  const barHeight = runsTab ? runFilters.barHeight : props.search.barHeight
  const loadFailed = !catalog.loaded && catalog.error !== null
  return (
    <View style={styles.screen}>
      {props.header({
        trailing: props.direct ? null : (
          <AutomationNewButton disabled={disabled || !catalog.loaded} onPress={props.onCreate} />
        )
      })}
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[
          styles.grouped,
          // The bar's height counts the bottom inset the screen already pads.
          barHeight !== null && { paddingBottom: Math.max(barHeight - insets.bottom, 0) }
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {props.notes}
        {loadFailed ? null : runsTab ? (
          <AutomationRunsView
            query={runFilters.query}
            outcome={runFilters.outcome}
            history={history}
            connected={catalog.connected}
            live={props.live}
            onSelect={props.onRun}
          />
        ) : (
          <AutomationList
            search={props.search}
            rows={catalog.rows}
            loaded={catalog.loaded}
            disabled={disabled}
            projectName={props.projectName}
            onCreate={props.onCreate}
            onOpen={props.onOpen}
            onToggle={props.onToggle}
          />
        )}
      </ScrollView>
      {runsTab && !loadFailed ? (
        <AutomationRunsBar filters={runFilters} rows={catalog.rows} />
      ) : null}
      <AutomationListBar search={props.search} covered={!props.live} />
    </View>
  )
}
