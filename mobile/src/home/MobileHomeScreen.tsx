import { useCallback, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Alert, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAppScreenFocus } from '../navigation/use-app-screen-focus'
import { useBackClaim } from '../navigation/use-back-claim'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useOpenMobileAccounts } from '../accounts/use-open-mobile-accounts'
import { ActionSheetModal } from '../components/sheets/ActionSheetModal'
import { ConfirmModal } from '../components/sheets/ConfirmModal'
import { getHostListActionSheetActions } from '../host-list-action-sheet-actions'
import { triggerError, triggerMediumImpact } from '../platform/haptics/haptics'
import { useMobileDictationClearance } from '../dictation/mobile-dictation-host-context'
import { ACTIVITY_UNREAD_TOGGLE_HEIGHT } from '../activity/MobileActivityUnreadToggle'
import { useAgentListRowActions } from '../agents/use-agent-list-row-actions'
import { useOpenMobileAutomations } from '../automations/use-open-mobile-automations'
import { spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import {
  useDisconnectHostClient,
  useForgetHostClient
} from '../transport/connection/host-client-hooks'
import { removeHostAndCloseClient } from '../host-catalog/host-removal-lifecycle'
import { loadHostCatalog, rereadHostCatalog } from '../host-catalog/host-store'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import { useOpenMobileHostEdit } from '../host-screen/identity/use-open-mobile-host-edit'
import { newWorkspaceOverlayHref } from '../new-workspace/new-workspace-overlay-route'
import { openPairingWithCode } from '../pairing/open-pairing-with-code'
import { useMobileHomeData } from './use-mobile-home-data'
import { useListedComputers, useRemoveQuestion } from '../account/computers/use-account-computers'
import { useSheetHost } from './use-home-computer-actions'
import { useHomeSparePage } from './use-home-spare-page'
import { HOME_TABS, type HomeTabId } from './tabs/home-tabs'
import { MobileHomeAgentsTab } from './tabs/MobileHomeAgentsTab'
import { useHomeTabs } from './tabs/use-home-tabs'
import { MobileHomeAutomationsTab } from './tabs/MobileHomeAutomationsTab'
import { MobileHomeBotsTab } from './tabs/MobileHomeBotsTab'
import { HomeNewBotSheet } from './bots/HomeNewBotSheet'
import { homeNewBotComputers, type HomeBotRow } from './bots/home-bot-rows'
import { botGroupRouteHref } from '../bots/bot-group-room-host'
import { holdsStoredBotHomeChat } from '../bots/chats/stored-bot-home-chat'
import { BotOpeningToast } from './bots/BotOpeningToast'
import { HomeSentTray } from './HomeSentTray'
import { useOpenBotHome } from '../bots/chats/use-open-bot-home'
import { MobileHomeFab } from './tabs/MobileHomeFab'
import { MobileHomeFeedTab } from './tabs/MobileHomeFeedTab'
import {
  HomeTabBarUnderKeyboard,
  HomeTabPane,
  homeMoreBadge,
  type HomeTabBadges
} from './tabs/MobileHomeTabBar'
import { HOME_MORE_ENTRY, useHomeTabOrder } from './tabs/home-tab-order'
import { MobileHomeActivityTab } from './tabs/MobileHomeActivityTab'
import { MobileHomeNavigation, type HomeNavigationHandle } from './tabs/MobileHomeNavigation'
import { MobileHomeUsageTab } from './tabs/MobileHomeUsageTab'
import { MobileHomeWorkspacesTab } from './tabs/MobileHomeWorkspacesTab'
import { useOpenMobileTasks } from '../tasks/use-open-mobile-tasks'
import { hostActionStatus, sameNetworkOnlyNote } from './apimes-host-action-detail'
import { isPairingGone } from '../transport/connection/connection-health'
import { classifyHomeHostConnection } from './home-host-connection-projection'
import { MobileHomeComputersTab } from './tabs/MobileHomeComputersTab'
import { HomeNetwork } from './MobileHomeNetwork'
import { HomeComputerChromeProvider } from './scope/HomeComputerChrome'
import { useHomeComputerChromeValue } from './scope/use-home-computer-chrome-value'
import { useHomeFocus } from './use-home-focus'
import { useHomeNewAutomation } from './use-home-new-automation'
import { useComputerOpening } from '../account/screens/AccountComputers'
import { useSameComputerQuestion } from '../account/screens/SameComputerQuestion'
import { isPairingRefused } from '../account/computers/pairing-refused'
import { takeComputerToAsk } from '../account/computers/repair-computer'
import { useRpcClientContext } from '../transport/connection/client-context'

// Floating button height (56), gap above the tab bar, hitSlop (6), and breathing room for trailing controls.
const FAB_CLEARANCE = 56 + spacing.lg + 6 + spacing.md

const SEARCH_BAR_TABS: ReadonlySet<HomeTabId> = new Set(['feed', 'agents', 'workspaces', 'bots'])

export function MobileHomeScreen() {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const { tab, visitedTabs, selectTab: switchTab } = useHomeTabs()
  const data = useMobileHomeData()
  const { sortedHosts, applyAgentActivity } = data
  useHomeSparePage(data.hostCatalogLoaded ? data.recentHosts.map((host) => host.id) : [])
  const insets = useSafeAreaInsets()
  const openMobileHostEdit = useOpenMobileHostEdit()
  const openMobileTasks = useOpenMobileTasks()
  const openMobileAutomations = useOpenMobileAutomations()
  const openMobileAccounts = useOpenMobileAccounts()
  const disconnectHostClient = useDisconnectHostClient()
  const forgetHostClient = useForgetHostClient()
  const queryClient = useQueryClient()
  const [actionTarget, setActionTarget] = useSheetHost(sortedHosts)
  const [confirmRemove, setConfirmRemove] = useRemoveQuestion()
  const [newBotOpen, setNewBotOpen] = useState(false)
  const openBotHome = useOpenBotHome({ standalone: true })
  const [tabBarHeight, setTabBarHeight] = useState(0)
  const [agentsBarHeight, setAgentsBarHeight] = useState(0)
  const [workspacesBarHeight, setWorkspacesBarHeight] = useState(0)
  const [botsBarHeight, setBotsBarHeight] = useState(0)
  const [feedBarHeight, setFeedBarHeight] = useState(0)
  // An older tap cannot open a chat after leaving Home or making another choice.
  const botTap = useRef(0)
  const [openingBot, setOpeningBot] = useState(false)
  const cancelBot = useCallback(() => {
    botTap.current += 1
    setOpeningBot(false)
  }, [])
  const cancelOpening = openingBot ? cancelBot : null
  const navigation = useRef<HomeNavigationHandle>(null)
  const openMore = useCallback(() => navigation.current?.openMore(), [])
  const tabOrder = useHomeTabOrder()
  const agentsBadge = data.agentsNeedingYou.length
  const { botsNeedingYou, activityNeedsYou } = data
  const badges = useMemo<HomeTabBadges>(
    () => ({ agents: agentsBadge, bots: botsNeedingYou, activity: activityNeedsYou }),
    [agentsBadge, botsNeedingYou, activityNeedsYou]
  )
  const selectTab = useCallback(
    (next: HomeTabId) => {
      cancelBot()
      switchTab(next)
    },
    [cancelBot, switchTab]
  )
  const focused = useHomeFocus(cancelBot)
  const agentActions = useAgentListRowActions(sortedHosts, applyAgentActivity)

  // Android Back from another tab returns to Feed before it leaves the app.
  useBackClaim(
    focused && (openingBot || tab !== 'feed')
      ? () => {
          if (openingBot) {
            cancelBot()
          } else {
            selectTab('feed')
          }
          return true
        }
      : null,
    'screen-guard'
  )

  // Stable handlers keep the memoized Feed sections and desktop rows from redrawing on every Home update.
  const { router, setHostCatalog, bots, allClients } = data
  const connections = useRpcClientContext()
  const { open: openComputer, repair, sheet: openingSheet, isOpening } = useComputerOpening()
  useAppScreenFocus(
    useCallback(() => {
      const computer = takeComputerToAsk()
      if (computer) {
        repair(computer)
      }
    }, [repair])
  )
  const reconnectHost = useCallback(
    async (hostId: string) => {
      const host =
        isPairingRefused(connections, hostId) && sortedHosts.find(({ id }) => id === hostId)
      if (host) {
        repair(host)
      } else {
        await connections.forceReconnect?.(hostId)
      }
    },
    [connections, repair, sortedHosts]
  )
  const openHost = useCallback(
    (host: HostCatalogEntry) => {
      if (host.credentialStatus === 'missing') {
        router.push('/pair-scan')
      } else if (host.credentialStatus === 'temporarily-unavailable') {
        void rereadHostCatalog()
          .then(setHostCatalog)
          .catch(() =>
            Alert.alert(
              t('home.screen.pairingCheckFailed', 'Could not check pairing'),
              t('home.screen.tryAgain', 'Please try again.')
            )
          )
      } else if (isPairingRefused(connections, host.id)) {
        // Its person removed this phone, or signed out, since: ask that computer again.
        repair(host)
      } else {
        router.push(`/h/${host.id}`)
      }
    },
    [connections, repair, router, setHostCatalog, t]
  )

  const openHostActions = useCallback(
    (host: HostCatalogEntry) => {
      triggerMediumImpact()
      if (host.profile) {
        setActionTarget(host.profile)
      } else {
        setConfirmRemove(host)
      }
    },
    [setActionTarget, setConfirmRemove]
  )

  const openTasks = useCallback((hostId: string) => openMobileTasks(hostId), [openMobileTasks])

  async function handleRemove(): Promise<void> {
    if (!confirmRemove) {
      return
    }
    const host = confirmRemove
    try {
      await removeHostAndCloseClient(host.id, forgetHostClient, queryClient)
      setConfirmRemove(null)
      data.setHostCatalog(await loadHostCatalog())
    } catch {
      setConfirmRemove(host)
      triggerError()
      Alert.alert(
        t('home.screen.removeComputerFailed', 'Couldn’t remove computer'),
        t('home.screen.tryAgain', 'Please try again.')
      )
    }
  }

  const pairDesktop = useCallback(() => router.push('/pair-scan'), [router])
  const pastePairingCode = useCallback(
    (code: string) => {
      openPairingWithCode(code, router)
    },
    [router]
  )
  const openSettings = useCallback(() => router.push('/settings'), [router])
  const openBot = useCallback(
    async (row: HomeBotRow, paneKey?: string) => {
      const tap = ++botTap.current
      setOpeningBot(false)
      if (row.kind === 'shared') {
        // A shared agent opens while its owner's computer is away: its page says so.
        router.push(
          `/h/${encodeURIComponent(row.pairedHostId)}/shared/${encodeURIComponent(row.environmentId)}`
        )
        return
      }
      if (row.offline) {
        const stored = row.kind === 'bot' && (await holdsStoredBotHomeChat(row, row.bot))
        if (tap !== botTap.current) {
          return
        }
        if (!stored) {
          Alert.alert(
            t('bots.list.cantReach', 'Can’t reach {{host}}. Its bots show when it’s back.', {
              host: row.hostLabel
            })
          )
          return
        }
      }
      if (row.kind === 'bot') {
        openBotHome(row, row.bot, {
          ...(row.offline ? { offline: true } : { paneKey }),
          onWaiting: setOpeningBot,
          current: () => tap === botTap.current
        })
      } else {
        router.push(botGroupRouteHref(row.pairedHostId, row.group.id, row.executionHost))
      }
    },
    [openBotHome, router, t]
  )
  // + shows only when a connected computer takes a new bot; the tab's lines say why not.
  const canCreateBot = useMemo(
    () => homeNewBotComputers(bots, t).some((computer) => computer.refusal === undefined),
    [bots, t]
  )
  const openWorkspaces = useCallback(() => selectTab('workspaces'), [selectTab])
  const openNewBot = useCallback(() => setNewBotOpen(true), [])
  const clientOf = useCallback(
    (pairedHostId: string) =>
      allClients.find((entry) => entry.hostId === pairedHostId)?.client ?? null,
    [allClients]
  )
  const actionConnection = actionTarget ? classifyHomeHostConnection(actionTarget, data, t) : null

  const accountComputers = useListedComputers()
  const { chrome, routes } = useHomeComputerChromeValue(data, openHostActions, {
    computers: accountComputers,
    onConnect: openComputer
  })
  const sameQuestion = useSameComputerQuestion(
    data.hostCatalog,
    chrome.dotStates,
    focused && !isOpening
  )
  const newAutomation = useHomeNewAutomation(
    data.connectedHosts,
    chrome.scope.hostId,
    data.hostConnections
  )
  const createWorkspace = () =>
    router.push(newWorkspaceOverlayHref(data.connectedHosts.map((host) => host.id)))
  const newWorkspace = data.connectedHosts.length > 0 ? createWorkspace : undefined
  const fab =
    tab === 'automations' && newAutomation.available
      ? {
          label: t('home.automationsTab.newAutomation', 'New automation'),
          onPress: newAutomation.create
        }
      : null
  // What Home's bottom chrome covers: the tab bar, plus the open tab's bar or button above it.
  const barHeights: Partial<Record<HomeTabId, number>> = {
    feed: data.hostCatalog.length ? feedBarHeight : 0,
    agents: agentsBarHeight,
    workspaces: workspacesBarHeight,
    bots: botsBarHeight,
    activity: ACTIVITY_UNREAD_TOGGLE_HEIGHT + spacing.lg,
    automations: newAutomation.available ? FAB_CLEARANCE : 0
  }
  const bottomCovered = tabBarHeight + (barHeights[tab] ?? 0)
  // The pill floats over whatever screen is on top, so only a focused Home asks it to clear Home's bars.
  useMobileDictationClearance(focused ? bottomCovered : 0)
  const feedBottomInset = spacing.xl + feedBarHeight
  const automationsBottomInset = spacing.xl + (newAutomation.available ? FAB_CLEARANCE : 0)

  return (
    // Agent rows swipe; no gesture root sits above Home.
    <GestureHandlerRootView style={styles.fill}>
      <HomeComputerChromeProvider value={chrome}>
        <SafeAreaView style={styles.container} edges={['top']}>
          <View style={styles.fill}>
            <HomeNetwork
              routes={routes}
              catalogAuthoritative={data.hostCatalogAuthoritative}
              catalogLoaded={data.hostCatalogLoaded}
            >
              {HOME_TABS.map((id) =>
                visitedTabs.has(id) ? (
                  <HomeTabPane key={id} visible={id === tab} spinnerActive={focused && id === tab}>
                    {id === 'feed' ? (
                      <MobileHomeFeedTab
                        onNewWorkspace={newWorkspace}
                        onNewBot={canCreateBot ? openNewBot : undefined}
                        barHeight={feedBarHeight}
                        onBarHeightChange={setFeedBarHeight}
                        data={data}
                        bottomInset={feedBottomInset}
                        agentHandlers={agentActions.handlers}
                        onOpenBot={openBot}
                        onOpenHost={openHost}
                        onOpenHostActions={openHostActions}
                        onPairDesktop={pairDesktop}
                        onPastePairingCode={pastePairingCode}
                        onOpenTasks={openTasks}
                        onOpenSettings={openSettings}
                        onOpenMore={HOME_MORE_ENTRY === 'header' ? openMore : undefined}
                        moreBadge={homeMoreBadge(tabOrder, badges)}
                        active={focused && id === tab}
                      />
                    ) : id === 'bots' ? (
                      <MobileHomeBotsTab
                        onCancelOpening={id === tab && !agentActions.message ? cancelOpening : null}
                        onPairDesktop={pairDesktop}
                        onReconnect={reconnectHost}
                        onOpenFeed={() => selectTab('feed')}
                        data={data}
                        bottomInset={spacing.xl}
                        active={id === tab}
                        onBarHeightChange={setBotsBarHeight}
                        canCreateBot={canCreateBot}
                        onNewBot={openNewBot}
                        onOpenBot={openBot}
                      />
                    ) : id === 'agents' ? (
                      <MobileHomeAgentsTab
                        data={data}
                        handlers={agentActions.handlers}
                        active={id === tab}
                        onBarHeightChange={setAgentsBarHeight}
                        onNewWorkspace={newWorkspace}
                      />
                    ) : id === 'automations' ? (
                      <MobileHomeAutomationsTab
                        active={id === tab}
                        screenFocused={focused}
                        hosts={data.sortedHosts}
                        hostStates={data.hostStates}
                        hostCatalogLoaded={data.hostCatalogLoaded}
                        bottomInset={automationsBottomInset}
                        onOpenAutomations={openMobileAutomations}
                      />
                    ) : id === 'workspaces' ? (
                      <MobileHomeWorkspacesTab
                        data={data}
                        active={id === tab}
                        onBarHeightChange={setWorkspacesBarHeight}
                        onNewWorkspace={newWorkspace}
                      />
                    ) : id === 'activity' ? (
                      <MobileHomeActivityTab
                        data={data}
                        agentHandlers={agentActions.handlers}
                        active={focused && id === tab}
                      />
                    ) : id === 'usage' ? (
                      <MobileHomeUsageTab
                        data={data}
                        active={id === tab}
                        bottomInset={spacing.xl}
                        onOpenAccounts={openMobileAccounts}
                      />
                    ) : (
                      <MobileHomeComputersTab
                        data={data}
                        active={id === tab}
                        bottomInset={spacing.xl}
                        onOpenHost={openHost}
                        onOpenHostActions={openHostActions}
                        onPairDesktop={pairDesktop}
                        onPastePairingCode={pastePairingCode}
                        onOpenAccounts={openMobileAccounts}
                        onOpenWorkspaces={openWorkspaces}
                      />
                    )}
                  </HomeTabPane>
                ) : null
              )}
            </HomeNetwork>
            <MobileHomeFab
              visible={fab != null}
              accessibilityLabel={fab?.label ?? ''}
              bottom={spacing.lg}
              onPress={() => fab?.onPress()}
            />
          </View>
          <View onLayout={(event) => setTabBarHeight(event.nativeEvent.layout.height)}>
            <HomeTabBarUnderKeyboard focused={focused}>
              <MobileHomeNavigation
                ref={navigation}
                focused={focused}
                active={tab}
                bottomInset={insets.bottom}
                badges={badges}
                connectedHosts={data.connectedHosts}
                hostConnections={data.hostConnections}
                onSelect={selectTab}
              />
            </HomeTabBarUnderKeyboard>
          </View>
          {agentActions.sheet}
          {openingSheet}
          {sameQuestion}
          {newAutomation.sheet}
          <HomeNewBotSheet
            visible={newBotOpen}
            bots={bots}
            clientOf={clientOf}
            onClose={() => setNewBotOpen(false)}
          />
          <ActionSheetModal
            visible={actionTarget != null}
            title={actionTarget?.name}
            message={
              actionTarget
                ? [
                    actionConnection &&
                      hostActionStatus(
                        actionConnection,
                        data.hostConnections[actionTarget.id]?.path,
                        t
                      ),
                    // The why behind a row's "same Wi-Fi only".
                    actionTarget.relay ? null : sameNetworkOnlyNote(t)
                  ]
                    .filter(Boolean)
                    .join('\n')
                : undefined
            }
            actions={getHostListActionSheetActions({
              host: actionTarget,
              state: actionConnection?.state ?? 'disconnected',
              hasEverConnected:
                actionTarget != null && data.hostLastConnected[actionTarget.id] != null,
              onDismiss: () => setActionTarget(null),
              needsPairing: actionConnection !== null && isPairingGone(actionConnection.verdict),
              onReconnect: (hostId) => void reconnectHost(hostId),
              onDisconnect: disconnectHostClient,
              onDiagnostics: (hostId) =>
                data.router.push({ pathname: '/connection-log', params: { hostId } }),
              onEdit: openMobileHostEdit,
              onRemove: (host) => setConfirmRemove(host),
              t
            })}
            onClose={() => setActionTarget(null)}
          />
          <ConfirmModal
            visible={confirmRemove != null}
            title={t('home.screen.removeComputerTitle', 'Remove computer')}
            message={t(
              'home.screen.removeComputerMessage',
              'Remove “{{name}}”? You can pair it again later.',
              { name: confirmRemove?.name }
            )}
            confirmLabel={t('common.remove', 'Remove')}
            destructive
            onConfirm={() => void handleRemove()}
            onCancel={() => setConfirmRemove(null)}
          />
        </SafeAreaView>
      </HomeComputerChromeProvider>
      <HomeSentTray
        bottomInset={bottomCovered}
        overSearchBar={SEARCH_BAR_TABS.has(tab) && (barHeights[tab] ?? 0) > 0}
      >
        {(toastInset) => (
          <BotOpeningToast
            message={agentActions.message}
            onCancel={tab === 'bots' ? null : cancelOpening}
            bottomInset={toastInset}
          />
        )}
      </HomeSentTray>
    </GestureHandlerRootView>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  // Settings' grouped grey, so Home's white groups read in light.
  container: { flex: 1, backgroundColor: colors.groupedPage },
  fill: { flex: 1 }
}))
