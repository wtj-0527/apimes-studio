import { View } from 'react-native'
import { Laptop, MessagesSquare } from '../components/icons/app-icons'
import { MobileStateView } from '../components/feedback/MobileStateView'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import { useHostDisplay } from '../host-descriptors/use-host-display'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { spacing } from '../theme/mobile-theme'
import { useHomeComputerChrome } from './scope/HomeComputerChrome'
import { canReconnectAny } from './home-host-connection-projection'
import { HomeComputersNoticeRow, useHomeComputersNotice } from './MobileHomeComputersNotice'
import { MobileHomeHostList } from './MobileHomeHostList'
import { MobileHomeTabEmpty } from './tabs/MobileHomeTabEmpty'
import type { MobileHomeData } from './use-mobile-home-data'

export type MobileHomeFeedStatusHandlers = {
  onOpenHost: (host: HostCatalogEntry) => void
  onOpenHostActions: (host: HostCatalogEntry) => void
  onPairDesktop: () => void
  onReconnectAll: () => void
  onPairAgain: () => void
  onOpenComputers: () => void
}

/** The end of Home: the computers while none is connected, else what to do when nothing is listed above. */
export function MobileHomeFeedStatus(
  props: MobileHomeFeedStatusHandlers & {
    data: MobileHomeData
    /** No computer is connected, so they stand in for the chats. */
    showsComputers: boolean
    /** Chats, or their placeholders, are listed above. */
    hasRows: boolean
    hasReplies: boolean
    /** A computer that may answer hasn't yet. */
    awaiting: boolean
    /** Absent while no computer is connected to start one on. */
    onNewWorkspace?: () => void
  }
) {
  const { data } = props
  const t = useMobileTranslation()
  const chrome = useHomeComputerChrome()
  const isConnected = data.connectedHosts.length > 0
  const notice = useHomeComputersNotice({
    hosts: data.sortedHostCatalog,
    hostStates: data.hostStates,
    now: data.agentList.now
  })
  if (props.showsComputers) {
    return (
      <MobileHomeHostList
        autoConnectHostIds={data.autoConnectHostIds}
        first={!props.hasReplies}
        hostAttempts={data.hostAttempts}
        hostLastConnected={data.hostLastConnected}
        hostConnections={data.hostConnections}
        hosts={data.sortedHostCatalog}
        toConnect={chrome?.toConnect ?? []}
        onConnect={chrome?.onConnect}
        hostStates={data.hostStates}
        needsYouByHost={data.needsYouByHost}
        now={data.agentList.now}
        worktreeInfo={data.worktreeInfo}
        onOpen={props.onOpenHost}
        onOpenActions={props.onOpenHostActions}
        onPairDesktop={props.onPairDesktop}
        onReconnectAll={canReconnectAny(data.sortedHostCatalog, data) ? props.onReconnectAll : null}
        onPairAgain={props.onPairAgain}
      />
    )
  }
  const scopedId = chrome?.scope.hostId ?? null
  const scoped = data.sortedHostCatalog.find((host) => host.id === scopedId)
  return (
    <>
      {notice ? (
        <View style={{ marginTop: spacing.lg }}>
          <HomeComputersNoticeRow notice={notice} onOpenComputers={props.onOpenComputers} />
        </View>
      ) : null}
      {props.hasRows ? null : !isConnected ? (
        <MobileStateView
          loading
          title={t('connection.connectionHealth.connecting', 'Connecting…')}
        />
      ) : scoped && data.hostStates[scoped.id] !== 'connected' ? (
        <ScopedComputerAway host={scoped} onOpenComputers={props.onOpenComputers} />
      ) : props.awaiting || !data.bots.firstListed ? (
        <MobileStateView loading title={t('common.loading', 'Loading…')} />
      ) : (
        <MobileHomeTabEmpty
          icon={MessagesSquare}
          centred
          title={t('home.feedEmpty.noChats', 'No chats yet')}
          message={t('home.feedEmpty.noChatsMessage', 'Start one and it shows up here.')}
          action={
            props.onNewWorkspace && {
              label: t('home.feedEmpty.newChat', 'New chat'),
              onPress: props.onNewWorkspace
            }
          }
        />
      )}
    </>
  )
}

function ScopedComputerAway(props: { host: HostCatalogEntry; onOpenComputers: () => void }) {
  const t = useMobileTranslation()
  return (
    <MobileHomeTabEmpty
      icon={Laptop}
      title={t('home.feedEmpty.computerAway', '{{name}} isn’t connected', {
        name: useHostDisplay(props.host).title
      })}
      message={t('home.feedEmpty.computerAwayMessage', 'Reconnect it in Computers.')}
      action={{
        label: t('home.bots.openComputers', 'Open Computers'),
        onPress: props.onOpenComputers
      }}
    />
  )
}
