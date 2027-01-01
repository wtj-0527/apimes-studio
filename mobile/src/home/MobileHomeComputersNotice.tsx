import { useMemo } from 'react'
import { phoneAccount } from '../account/phone-account'
import { needsUpdate } from '../account/computers/account-computers'
import { usePhoneComputersState } from '../account/computers/use-account-computers'
import { OrcaUnreachableLine, UpdateNeededLine } from '../account/screens/SignedOutLine'
import { CircleAlert } from '../components/icons/app-icons'
import { ListGroup, ListRow } from '../components/list/ListGroup'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { ConnectionState } from '../transport/connection/connection-state'

export type HomeComputersNotice = 'unreachable' | 'update' | null

/** What is wrong with the account's computers as a whole, rather than with one of them. */
export function useHomeComputersNotice(args: {
  hosts: readonly HostCatalogEntry[]
  hostStates: Readonly<Record<string, ConnectionState>>
  now: number
}): HomeComputersNotice {
  const { hosts, hostStates, now } = args
  const account = usePhoneComputersState()
  return useMemo(() => {
    // A computer the sign-in opened takes only a pass that is still good, which comes from APIMes.
    const waitsForAccount =
      account.problem === 'unreachable' &&
      hosts.some((host) => host.openedBy && hostStates[host.id] !== 'connected') &&
      (phoneAccount.heldSession()?.phonePass?.expiresAt ?? 0) <= now
    return waitsForAccount ? 'unreachable' : needsUpdate(hosts, account) ? 'update' : null
  }, [account, hosts, hostStates, now])
}

/** Above the computers themselves. */
export function HomeComputersNoticeLine({ notice }: { notice: HomeComputersNotice }) {
  return notice === 'unreachable' ? (
    <OrcaUnreachableLine />
  ) : notice === 'update' ? (
    <UpdateNeededLine />
  ) : null
}

/** On Home, which lists no computers: the same words, leading to them. */
export function HomeComputersNoticeRow(props: {
  notice: HomeComputersNotice
  onOpenComputers: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  if (props.notice === null) {
    return null
  }
  return (
    <ListGroup>
      <ListRow
        title={
          props.notice === 'unreachable'
            ? t('account.signIn.unreachable', 'Can’t reach APIMes. Check your internet connection.')
            : t('account.computers.updateNeeded', 'Computer missing? \nUpdate Orca on it.').replace(
                '\n',
                ''
              )
        }
        wrapTitle
        leading={<CircleAlert size={18} color={colors.statusAmber} />}
        navigates
        onPress={props.onOpenComputers}
      />
    </ListGroup>
  )
}
