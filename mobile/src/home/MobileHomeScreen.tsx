import { useFocusEffect } from 'expo-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Alert, BackHandler, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useOpenMobileAccounts } from '../accounts/use-open-mobile-accounts'
import { ActionSheetModal } from '../components/sheets/ActionSheetModal'
import { ConfirmModal } from '../components/sheets/ConfirmModal'
import { getHostListActionSheetActions } from '../host-list-action-sheet-actions'
import { triggerError, triggerMediumImpact } from '../platform/haptics/haptics'
import { useMobileDictationClearance } from '../dictation/mobile-dictation-host-context'
import { useAgentListRowActions } from '../agents/use-agent-list-row-actions'
import { useOpenMobileTasks } from '../tasks/use-open-mobile-tasks'
import { useOpenMobileAutomations } from '../automations/use-open-mobile-automations'
import { spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import {
  useDisconnectHostClient,
  useForgetHostClient
} from '../transport/connection/host-client-hooks'
import { hostActionStatus, sameNetworkOnlyNote } from './apimes-host-action-detail'
import { isPairingGone } from '../transport/connection/connection-health'
import { classifyHomeHostConnection } from './home-host-connection-projection'
import { removeHostAndCloseClient } from '../host-catalog/host-removal-lifecycle'
import { loadHostCatalog } from '../host-catalog/host-store'
import type { HostCatalogEntry, HostProfile } from '../host-catalog/host-profile'
import { useOpenMobileHostEdit } from '../host-screen/identity/use-open-mobile-host-edit'
import { newWorkspaceOverlayHref } from '../new-workspace/new-workspace-overlay-route'
import { handOffPastedPairingCode } from '../pairing/pasted-pairing-code'
import { useMobileHomeData } from './use-mobile-home-data'
import { useHomeSparePage } from './use-home-spare-page'
import { HOME_TABS, type HomeTabId } from './tabs/home-tabs'
import { useHomeTabs } from './tabs/use-home-tabs'
import { MobileHomeAgentsTab } from './tabs/MobileHomeAgentsTab'
import { useHomeSessionsSegment } from './tabs/use-home-sessions-segment'
import { MobileHomeAutomationsTab } from './tabs/MobileHomeAutomationsTab'
import { MobileHomeBotsTab } from './tabs/MobileHomeBotsTab'
import { HomeNewBotSheet } from './bots/HomeNewBotSheet'
import { homeNewBotComputers, type HomeBotRow } from './bots/home-bot-rows'
import { botGroupRouteHref } from '../bots/bot-group-room-host'
import { useOpenBotHome } from '../bots/chats/use-open-bot-home'
import { MobileHomeFab } from './tabs/MobileHomeFab'
import { MobileHomeFeedTab } from './tabs/MobileHomeFeedTab'
import { MobileHomeComputersTab } from './tabs/MobileHomeComputersTab'
import { HomeNetwork } from './MobileHomeNetwork'
import { HomeComputerChromeProvider } from './scope/HomeComputerChrome'
import { useHomeComputerChromeValue } from './scope/use-home-computer-chrome-value'
import { useHomeNewAutomation } from './use-home-new-automation'
import { useAccountComputers, useComputerOpening } from '../account/screens/AccountComputers'
import { isPairingRefused, isPairingRefusedForGood } from '../account/computers/pairing-refused'
import { hasRefused } from '../account/computers/open-listed-computer'
import { repairComputer, takeComputerToAsk } from '../account/computers/repair-computer'
import { useRpcClientContext } from '../transport/connection/client-context'
import { MobileHomeTabBar, HomeTabBarUnderKeyboard, HomeTabPane } from './tabs/MobileHomeTabBar'

// Floating button height (56), gap above the tab bar, hitSlop (6), and breathing room for trailing controls.
const FAB_CLEARANCE = 56 + spacing.lg + 6 + spacing.md
// Home stays in front for long, so it asks less often than the account's own page.
const HOME_COMPUTERS_REFRESH_MS = 30_000

export function MobileHomeScreen() {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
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
  const [actionTarget, setActionTarget] = useState<HostProfile | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<{ id: string; name: string } | null>(null)
  const { tab, visitedTabs, selectTab } = useHomeTabs()
  const [newBotOpen, setNewBotOpen] = useState(false)
  const openBotHome = useOpenBotHome({ standalone: true })
  const [tabBarHeight, setTabBarHeight] = useState(0)
  const [agentsBarHeight, setAgentsBarHeight] = useState(0)
  const [botsBarHeight, setBotsBarHeight] = useState(0)
  const [feedBarHeight, setFeedBarHeight] = useState(0)
  const [focused, setFocused] = useState(true)
  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      return () => setFocused(false)
    }, [])
  )
  // What Home's bottom chrome covers: the tab bar, plus the Feed, Agents or Bots bar above it.
  const barHeights: Partial<Record<HomeTabId, number>> = {
    feed: data.hostCatalog.length ? feedBarHeight : 0,
    agents: agentsBarHeight,
    bots: botsBarHeight
  }
  const bottomCovered = tabBarHeight + (barHeights[tab] ?? 0)
  // The pill floats over whatever screen is on top, so only a focused Home asks it to clear Home's bars.
  useMobileDictationClearance(focused ? bottomCovered : 0)
  const agentActions = useAgentListRowActions(bottomCovered, sortedHosts, applyAgentActivity)

  // Android Back from another tab returns to Feed before it leaves the app.
  useFocusEffect(
    useCallback(() => {
      if (tab === 'feed') {
        return undefined
      }
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        selectTab('feed')
        return true
      })
      return () => subscription.remove()
    }, [selectTab, tab])
  )

  // Stable handlers keep the memoized Feed sections and desktop rows from redrawing on every Home update.
  const { router, setHostCatalog, bots, allClients } = data
  const sessionsTab = useHomeSessionsSegment(useCallback(() => selectTab('agents'), [selectTab]))
  const connections = useRpcClientContext()
  const { open: openComputer, repair, sheet: openingSheet } = useComputerOpening()
  const awaitingAnswer = useRef<AbortController | null>(null)
  useFocusEffect(
    useCallback(() => {
      awaitingAnswer.current?.abort()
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
        void loadHostCatalog()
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
        // Tapped before the computer answered: its refusal, if it comes, asks it without another tap.
        const waiting = new AbortController()
        awaitingAnswer.current = waiting
        void hasRefused(connections, host.id, waiting.signal).then(() => {
          if (!waiting.signal.aborted && isPairingRefusedForGood(connections, host.id)) {
            repairComputer(router, connections, host.id)
          }
        })
      }
    },
    [connections, repair, router, setHostCatalog, t]
  )

  const openHostActions = useCallback((host: HostCatalogEntry) => {
    triggerMediumImpact()
    if (host.profile) {
      setActionTarget(host.profile)
    } else {
      setConfirmRemove(host)
    }
  }, [])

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
      handOffPastedPairingCode(code)
      router.push('/pair-scan')
    },
    [router]
  )
  const openSettings = useCallback(() => router.push('/settings'), [router])
  const openBot = useCallback(
    (row: HomeBotRow, paneKey?: string) =>
      // A shared agent opens while its owner's computer is away: its page says so.
      row.kind === 'shared'
        ? router.push(
            `/h/${encodeURIComponent(row.pairedHostId)}/shared/${encodeURIComponent(row.environmentId)}`
          )
        : row.offline
          ? Alert.alert(
              t('bots.list.cantReach', 'Can’t reach {{host}}. Its bots show when it’s back.', {
                host: row.hostLabel
              })
            )
          : row.kind === 'bot'
            ? openBotHome(row, row.bot, paneKey ? { paneKey } : undefined)
            : router.push(botGroupRouteHref(row.pairedHostId, row.group.id, row.executionHost)),
    [openBotHome, router, t]
  )
  // + shows only when a connected computer takes a new bot; the tab's lines say why not.
  const canCreateBot = useMemo(
    () => homeNewBotComputers(bots, t).some((computer) => computer.refusal === undefined),
    [bots, t]
  )
  const openNewBot = useCallback(() => setNewBotOpen(true), [])
  const clientOf = useCallback(
    (pairedHostId: string) =>
      allClients.find((entry) => entry.hostId === pairedHostId)?.client ?? null,
    [allClients]
  )
  const actionConnection = actionTarget ? classifyHomeHostConnection(actionTarget, data, t) : null

  const accountComputers = useAccountComputers(HOME_COMPUTERS_REFRESH_MS)
  const { chrome, routes } = useHomeComputerChromeValue(data, openHostActions, {
    computers: accountComputers,
    onConnect: openComputer
  })
  const newAutomation = useHomeNewAutomation(
    data.connectedHosts,
    chrome.scope.hostId,
    data.hostConnections
  )
  const newWorkspace = () =>
    data.router.push(newWorkspaceOverlayHref(data.connectedHosts.map((host) => host.id)))
  const automationsHasFab = newAutomation.available
  const fab =
    tab === 'automations' && automationsHasFab
      ? {
          label: t('home.automationsTab.newAutomation', 'New automation'),
          onPress: newAutomation.create
        }
      : null
  const feedBottomInset = spacing.xl + feedBarHeight
  const automationsBottomInset = spacing.xl + (automationsHasFab ? FAB_CLEARANCE : 0)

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
                        onNewWorkspace={data.connectedHosts.length > 0 ? newWorkspace : undefined}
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
                        active={id === tab}
                      />
                    ) : id === 'bots' ? (
                      <MobileHomeBotsTab
                        onPairDesktop={pairDesktop}
                        onReconnect={reconnectHost}
                        onOpenFeed={() => selectTab('feed')}
                        data={data}
                        bottomInset={spacing.xl}
                        active={id === tab}
                        onBarHeightChange={setBotsBarHeight}
                        onNewBot={canCreateBot ? openNewBot : undefined}
                        onOpenBot={openBot}
                      />
                    ) : id === 'agents' ? (
                      <MobileHomeAgentsTab
                        segment={sessionsTab.segment}
                        onSegmentChange={sessionsTab.setSegment}
                        data={data}
                        handlers={agentActions.handlers}
                        active={id === tab}
                        onBarHeightChange={setAgentsBarHeight}
                        onNewWorkspace={data.connectedHosts.length > 0 ? newWorkspace : undefined}
                      />
                    ) : id === 'automations' ? (
                      <MobileHomeAutomationsTab
                        active={id === tab}
                        hosts={data.sortedHosts}
                        hostStates={data.hostStates}
                        hostCatalogLoaded={data.hostCatalogLoaded}
                        bottomInset={automationsBottomInset}
                        onOpenAutomations={openMobileAutomations}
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
              <MobileHomeTabBar
                tabs={HOME_TABS}
                active={tab}
                bottomInset={insets.bottom}
                agentsBadge={data.agentsNeedingYou.length}
                botsBadge={data.bots.needsYou}
                onSelect={selectTab}
              />
            </HomeTabBarUnderKeyboard>
          </View>
          {agentActions.sheet}
          {openingSheet}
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
              hasEverConnected: actionTarget
                ? (data.hostLastConnected[actionTarget.id] ?? null) != null
                : false,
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
              {
                name: confirmRemove?.name
              }
            )}
            confirmLabel={t('common.remove', 'Remove')}
            destructive
            onConfirm={() => void handleRemove()}
            onCancel={() => setConfirmRemove(null)}
          />
        </SafeAreaView>
      </HomeComputerChromeProvider>
    </GestureHandlerRootView>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  // Settings' grouped grey, so Home's white groups read in light.
  container: { flex: 1, backgroundColor: colors.groupedPage },
  fill: { flex: 1 }
}))
