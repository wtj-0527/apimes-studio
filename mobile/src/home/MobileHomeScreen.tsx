import { useCallback, useMemo, useRef, useState } from 'react'
import { Alert, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useBackClaim } from '../navigation/use-back-claim'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useOpenMobileAccounts } from '../accounts/use-open-mobile-accounts'
import { useMobileDictationClearance } from '../dictation/mobile-dictation-host-context'
import { ACTIVITY_UNREAD_TOGGLE_HEIGHT } from '../activity/MobileActivityUnreadToggle'
import { useAgentListRowActions } from '../agents/use-agent-list-row-actions'
import { useOpenMobileAutomations } from '../automations/use-open-mobile-automations'
import { spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { rereadHostCatalog } from '../host-catalog/host-store'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import { newWorkspaceOverlayHref } from '../new-workspace/new-workspace-overlay-route'
import { openPairingWithCode } from '../pairing/open-pairing-with-code'
import { useMobileHomeData } from './use-mobile-home-data'
import { useListedComputers } from '../account/computers/use-account-computers'
import { useHomeComputerActionSheets } from './use-home-computer-action-sheets'
import { useHomeSparePage } from './use-home-spare-page'
import { HOME_TABS, type HomeTabId } from './tabs/home-tabs'
import { MobileHomeAgentsTab } from './tabs/MobileHomeAgentsTab'
import { useHomeTabs } from './tabs/use-home-tabs'
import { useHomeMoreBack } from './tabs/use-home-more-back'
import { HomeMoreBack } from './tabs/HomeMoreBack'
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
import { MobileHomeComputersTab } from './tabs/MobileHomeComputersTab'
import { HomeNetwork } from './MobileHomeNetwork'
import { HomeComputerChromeProvider } from './scope/HomeComputerChrome'
import { useHomeComputerChromeValue } from './scope/use-home-computer-chrome-value'
import { useHomeFocus } from './use-home-focus'
import { useComputerToAsk } from './use-computer-to-ask'
import { useHomeNewAutomation } from './use-home-new-automation'
import { useComputerOpening } from '../account/screens/AccountComputers'
import { useSameComputerQuestion } from '../account/screens/SameComputerQuestion'
import { isPairingRefused } from '../account/computers/pairing-refused'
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
  const openMobileAutomations = useOpenMobileAutomations()
  const openMobileAccounts = useOpenMobileAccounts()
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
  const [sessionsFromFeed, setSessionsFromFeed] = useState(false)
  const selectTab = useCallback(
    (next: HomeTabId, fromFeed = false) => {
      setSessionsFromFeed(fromFeed)
      cancelBot()
      switchTab(next)
    },
    [cancelBot, switchTab]
  )
  const moreBack = useHomeMoreBack(tab, tabOrder, selectTab)
  const focused = useHomeFocus(cancelBot)
  const agentActions = useAgentListRowActions(sortedHosts, applyAgentActivity)

  // Android Back leaves a page opened from More, and returns to Feed from another tab before it leaves the app.
  useBackClaim(
    focused && (openingBot || tab !== 'feed')
      ? () => {
          if (openingBot) {
            cancelBot()
          } else if (moreBack) {
            moreBack()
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
  useComputerToAsk(repair)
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
  // One that refuses this phone asks a question of its own, so its row does that.
  const reconnectAll = useCallback(() => {
    for (const { id } of sortedHosts) {
      if (!isPairingRefused(connections, id)) {
        void connections.forceReconnect?.(id)
      }
    }
  }, [connections, sortedHosts])
  const pairAgain = useCallback(() => {
    const refusing = sortedHosts.filter(({ id }) => isPairingRefused(connections, id))
    // With several, a tap on the row says which one.
    if (refusing.length === 1) {
      repair(refusing[0]!)
    } else {
      router.push('/pair-scan')
    }
  }, [connections, repair, router, sortedHosts])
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

  const computerActions = useHomeComputerActionSheets(data, reconnectHost)
  const { openHostActions } = computerActions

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
  const openComputers = useCallback(() => selectTab('computers'), [selectTab])
  const openSessions = useCallback(() => {
    selectTab('agents', true)
  }, [selectTab])
  const openNewBot = useCallback(() => setNewBotOpen(true), [])
  const clientOf = useCallback(
    (pairedHostId: string) =>
      allClients.find((entry) => entry.hostId === pairedHostId)?.client ?? null,
    [allClients]
  )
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
          <HomeMoreBack onBack={moreBack}>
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
                        onReconnectAll={reconnectAll}
                        onPairAgain={pairAgain}
                        onOpenComputers={openComputers}
                        onOpenSessions={openSessions}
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
                        onOpenComputers={openComputers}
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
                        key={sessionsFromFeed ? 'feed' : 'sessions'}
                        fromFeed={sessionsFromFeed}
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
                        active={focused && id === tab}
                        bottomInset={spacing.xl}
                        onOpenHost={openHost}
                        onOpenHostActions={openHostActions}
                        onPairDesktop={pairDesktop}
                        onPastePairingCode={pastePairingCode}
                        onOpenAccounts={openMobileAccounts}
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
          </HomeMoreBack>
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
          {computerActions.sheets}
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
