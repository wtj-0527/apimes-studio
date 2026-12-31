import { memo, useCallback } from 'react'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { ConnectionState } from '../transport/connection/connection-state'
import { phoneAccount } from '../account/phone-account'
import { OrcaUnreachableLine, UpdateNeededLine } from '../account/screens/SignedOutLine'
import { needsUpdate } from '../account/computers/account-computers'
import { usePhoneComputersState } from '../account/computers/use-account-computers'
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import {
  classifyHomeHostConnection,
  type HomeHostConnections
} from './home-host-connection-projection'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import { MobileHomeDesktopRow } from './MobileHomeDesktopRow'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'
import type { ListedComputer } from '../../../src/shared/connector-computer-contract'
import { ComputerToConnectRow } from '../account/screens/AccountComputers'
import { ListGroup } from '../components/list/ListGroup'
import { useHostDescriptor } from '../host-descriptors/host-descriptor-store'

type MobileHomeHostListProps = {
  autoConnectHostIds: string[]
  first: boolean
  hostAttempts: Record<string, number>
  hostLastConnected: Record<string, number | null>
  hostConnections: HomeHostConnections
  hosts: HostCatalogEntry[]
  /** The account's computers not connected yet, after the paired ones. */
  toConnect: readonly ListedComputer[]
  onConnect?: (computer: ListedComputer) => void
  hostStates: Record<string, ConnectionState>
  /** Agents waiting on the user, per desktop. */
  needsYouByHost: Readonly<Record<string, number>>
  worktreeInfo: Record<string, HostWorktreeInfo>
  onOpen: (host: HostCatalogEntry) => void
  onOpenActions: (host: HostCatalogEntry) => void
  now: number
  onPairDesktop: () => void
}

/** Home's Computers section: one row per computer, paired or the account's, with pairing in the header. */
export function MobileHomeHostList(props: MobileHomeHostListProps) {
  const t = useMobileTranslation()
  const { onConnect } = props
  const account = usePhoneComputersState()
  // A computer the sign-in opened takes only a pass that is still good, which comes from APIMes.
  const waitsForAccount =
    account.problem === 'unreachable' &&
    props.hosts.some((host) => host.openedBy && props.hostStates[host.id] !== 'connected') &&
    (phoneAccount.heldSession()?.phonePass?.expiresAt ?? 0) <= props.now
  return (
    <>
      <MobileHomeSectionHeading
        flush
        title={t('home.listHeader.computersHeading', 'Computers')}
        first={props.first}
        count={props.hosts.length + props.toConnect.length}
        aside={t('home.replies.addComputer', 'Add computer')}
        onAsidePress={props.onPairDesktop}
      />
      <ListGroup>
        {props.hosts.map((host) => (
          <MobileHomeHostRow
            feed
            key={host.id}
            item={host}
            autoConnectHostIds={props.autoConnectHostIds}
            hostAttempts={props.hostAttempts}
            hostLastConnected={props.hostLastConnected}
            hostConnections={props.hostConnections}
            hostStates={props.hostStates}
            needsYou={props.needsYouByHost[host.id] ?? 0}
            worktreeInfo={props.worktreeInfo}
            onOpen={props.onOpen}
            onOpenActions={props.onOpenActions}
          />
        ))}
        {onConnect
          ? props.toConnect.map((computer) => (
              <ComputerToConnectRow
                key={computer.computerId}
                computer={computer}
                onConnect={onConnect}
              />
            ))
          : null}
      </ListGroup>
      {waitsForAccount ? <OrcaUnreachableLine /> : null}
      {!waitsForAccount && needsUpdate(props.hosts, account) ? <UpdateNeededLine /> : null}
    </>
  )
}

export type MobileHomeHostRowProps = Pick<
  MobileHomeHostListProps,
  | 'autoConnectHostIds'
  | 'hostAttempts'
  | 'hostLastConnected'
  | 'hostConnections'
  | 'hostStates'
  | 'worktreeInfo'
  | 'onOpen'
  | 'onOpenActions'
> & { item: HostCatalogEntry; needsYou: number; feed?: boolean }

/** One paired computer's row, opening it on tap and its actions on a long press. */
export const MobileHomeHostRow = memo(function MobileHomeHostRow(props: MobileHomeHostRowProps) {
  const { item, onOpen, onOpenActions } = props
  const t = useMobileTranslation()
  const descriptor = useHostDescriptor(item.id)
  const { state, verdict } = classifyHomeHostConnection(
    descriptor ? { ...item, relayTrialEndsAt: descriptor.relayTrialEndsAt } : item,
    props,
    t
  )
  const connection = props.hostConnections[item.id]
  const open = useCallback(() => onOpen(item), [item, onOpen])
  const openActions = useCallback(() => onOpenActions(item), [item, onOpenActions])

  return (
    <MobileHomeDesktopRow
      feed={props.feed}
      host={item}
      credentialStatus={item.credentialStatus}
      state={state}
      verdict={verdict}
      path={connection?.path ?? 'lan'}
      worktreeInfo={props.worktreeInfo[item.id]}
      needsYou={props.needsYou}
      onPress={open}
      onLongPress={openActions}
    />
  )
})
