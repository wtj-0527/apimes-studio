// APIMes fork layer: a host's `connectorAccess` from its last bots.list (connector-access.ts).
import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'
import { useNow } from './window-activity/use-now'
import { TRIAL_WARNING_MS, type ConnectorAccess } from '../../../shared/bots/connector-access'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { refreshBotHost, subscribeToBotCatalog } from './bot-catalog'
import { readBotHostConnectorAccess } from './bot-catalog-snapshot'

let followingAccount = false

// This computer's access follows its account's sign-in and capabilities (a subscription bought, a plan
// ended), which change without a bot notice.
function followAccountChanges(): void {
  if (followingAccount) {
    return
  }
  followingAccount = true
  let last = useAppStore.getState().orcaProfileAuthStatus
  useAppStore.subscribe((state) => {
    if (state.orcaProfileAuthStatus === last) {
      return
    }
    last = state.orcaProfileAuthStatus
    void refreshBotHost(LOCAL_EXECUTION_HOST_ID)
  })
}

export function useConnectorAccess(hostId: ExecutionHostId): ConnectorAccess {
  followAccountChanges()
  const read = (): ConnectorAccess => readBotHostConnectorAccess(hostId)
  const access = useSyncExternalStore(subscribeToBotCatalog, read, read)
  const now = useNow(60000, access.state === 'ok' && !!access.trial)
  if (access.state === 'ok' && access.trial && access.expiresAt) {
    return { ...access, expiringSoon: access.expiresAt - now <= TRIAL_WARNING_MS }
  }
  return access
}
