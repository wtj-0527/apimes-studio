import { useCallback, useMemo, useState } from 'react'
import { MobileStateView } from '../../components/feedback/MobileStateView'
import { RefreshControl } from '../../components/list/RefreshControl'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { spacing } from '../../theme/mobile-theme'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { MobileHomeData } from '../use-mobile-home-data'
import { MobileHomeWorkspaces } from '../workspaces/MobileHomeWorkspaces'
import { useHomeWorkspaceSheets } from '../workspaces/use-home-workspace-sheets'
import { useHomeWorkspaceView } from '../workspaces/use-home-workspace-view'
import { useHomeScopeHostId } from '../scope/HomeComputerChrome'
import {
  MobileHomeTabHeader,
  MobileHomeTabTitle,
  useMobileHomeTabTitle
} from './MobileHomeTabHeader'
import { useHomeTabSearch } from './use-home-tab-search'

/** The Workspaces page: every workspace on every paired computer, or on the one Home is scoped to. */
export function MobileHomeWorkspacesTab(props: {
  data: MobileHomeData
  /** The tab is showing; a hidden tab keeps its list but drops its bar. */
  active: boolean
  /** What the bar and keyboard cover, for Home's toasts. */
  onBarHeightChange: (height: number) => void
  /** Absent while no computer is connected to start one on. */
  onNewWorkspace?: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const { data, onBarHeightChange } = props
  const scopedId = useHomeScopeHostId()
  const scoped = useMemo(
    () =>
      scopedId
        ? { ...data, sortedHosts: data.sortedHosts.filter((host) => host.id === scopedId) }
        : data,
    [data, scopedId]
  )
  const workspaceView = useHomeWorkspaceView()
  const search = useHomeTabSearch()
  const [barHeight, setBarHeight] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const { sheets, ...rowPresses } = useHomeWorkspaceSheets(data, props.active, barHeight)
  const tabTitle = useMobileHomeTabTitle()
  const onBarHeight = useCallback(
    (height: number) => {
      setBarHeight(height)
      onBarHeightChange(height)
    },
    [onBarHeightChange]
  )
  const pullToRefresh = () => {
    setRefreshing(true)
    void data.refreshAgents(scopedId).finally(() => setRefreshing(false))
  }
  return (
    <>
      <MobileHomeTabHeader
        title={t('homeSessions.segments.workspaces', 'Workspaces')}
        tabTitle={tabTitle}
      />
      <MobileHomeTabTitle />
      {workspaceView.ready ? (
        <MobileHomeWorkspaces
          data={scoped}
          active={props.active}
          query={search.query}
          search={search.filterQuery}
          onQueryChange={search.onQueryChange}
          workspaceView={workspaceView}
          tabTitle={tabTitle}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={pullToRefresh}
              tintColor={colors.textSecondary}
              colors={[colors.textSecondary]}
            />
          }
          contentContainerStyle={[
            { paddingBottom: barHeight + spacing.sm },
            isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
          ]}
          onCoveredHeightChange={onBarHeight}
          onNewWorkspace={props.onNewWorkspace}
          rowPresses={rowPresses}
        />
      ) : (
        <MobileStateView loading title={t('homeWorkspaces.loading', 'Loading workspaces…')} />
      )}
      {sheets}
    </>
  )
}
