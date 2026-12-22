import { useCallback, useEffect, useRef, useState } from 'react'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useRouteHandoff } from '../../../navigation/route-handoff'
import { useHostClient } from '../../../transport/connection/host-client-hooks'
import { TransientToast, useTransientToast } from '../../../components/feedback/TransientToast'
import { useFocusEffect } from 'expo-router'
import { AppState } from 'react-native'
import {
  REMOTE_SERVER_UPDATE_MOBILE_CAPABILITY,
  type RemoteServerUpdaterSnapshot
} from '../../../../../src/shared/remote-runtime/host-catalog/remote-server-update'
import { useOptionalHostProtocolGates } from '../../../components/host-connection/host-protocol-gates-context'
import { ListRow } from '../../../components/list/ListGroup'
import { useMobileTranslation } from '../../../i18n/use-mobile-translation'
import { useRpcClientContext } from '../../../transport/connection/client-context'
import { readHostOrcaUpdate } from './host-orca-update'
import { useHostOrcaUpdate } from './use-host-orca-update'
import { studioStatus } from './StudioUpdateCard'

function useStudioSync(
  hostId: string,
  enabled: boolean,
  snapshot: RemoteServerUpdaterSnapshot | null
) {
  const connections = useRpcClientContext()
  const state = snapshot?.status.state
  const delay = !snapshot?.card
    ? 15000
    : state === 'idle' || state === 'not-available'
      ? 10000
      : state === 'available'
        ? 5000
        : 1000
  useFocusEffect(
    useCallback(() => {
      if (!enabled) {
        return
      }
      let stopped = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const poll = async () => {
        if (stopped) {
          return
        }
        const client = connections.getAllClients().find((entry) => entry.hostId === hostId)?.client
        if (client && AppState.currentState !== 'background') {
          await readHostOrcaUpdate(client, hostId)
        }
        if (!stopped) {
          timer = setTimeout(() => void poll(), delay)
        }
      }
      void poll()
      return () => {
        stopped = true
        clearTimeout(timer)
      }
    }, [enabled, connections, hostId, delay])
  )
}

export function StudioUpdateNotice({ hostId, open }: { hostId: string; open: () => void }) {
  const gates = useOptionalHostProtocolGates()
  const { snapshot } = useHostOrcaUpdate(hostId)
  const t = useMobileTranslation()
  const enabled = gates?.hostCapabilities.includes(REMOTE_SERVER_UPDATE_MOBILE_CAPABILITY) ?? false

  const countdown =
    snapshot?.status.state === 'downloaded' && snapshot.status.teamRestart?.phase === 'countdown'
  const [, tick] = useState(0)
  useEffect(() => {
    if (!countdown) {
      return
    }
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [countdown])
  if (!enabled || !snapshot?.card || snapshot.card.dismissed) {
    return null
  }
  const status = snapshot.status
  if (status.state === 'downloaded' && status.teamRestart?.phase === 'snoozed') {
    return null
  }
  if (
    status.state !== 'available' &&
    status.state !== 'downloaded' &&
    status.state !== 'downloading'
  ) {
    return null
  }
  return (
    <ListRow
      title={studioStatus(snapshot, t)}
      subtitle={t('apimes.hostUpdate.title', 'APIMes Studio')}
      navigates
      onPress={open}
    />
  )
}

export function StudioUpdateDiscovery({ hostId, notify }: { hostId: string; notify: boolean }) {
  const { state } = useHostClient(hostId)
  const { snapshot } = useHostOrcaUpdate(hostId)
  const gates = useOptionalHostProtocolGates()
  const enabled =
    state === 'connected' &&
    !!gates?.hostCapabilities.includes(REMOTE_SERVER_UPDATE_MOBILE_CAPABILITY)
  useStudioSync(hostId, enabled, snapshot)
  const { message, action, showActionToast } = useTransientToast()
  const { bottom } = useSafeAreaInsets()
  const router = useRouteHandoff()
  const t = useMobileTranslation()
  const seen = useRef<string | null>(null)
  useEffect(() => {
    if (!enabled || !snapshot?.card || snapshot.card.dismissed) {
      return
    }
    const s = snapshot.status
    if (s.state !== 'available' && s.state !== 'downloaded') {
      return
    }
    if (s.state === 'downloaded' && (s.installing || s.teamRestart?.phase === 'snoozed')) {
      return
    }
    const key =
      snapshot.runtimeId +
      '-' +
      s.version +
      (s.state === 'downloaded' && s.automaticInstallHeld ? '-held' : '')
    if (seen.current === key) {
      return
    }
    seen.current = key
    if (notify) {
      showActionToast('APIMes Studio · ' + studioStatus(snapshot, t), {
        label: t('host.updateNotice.update', 'Update'),
        onPress: () => router.push('/h/' + encodeURIComponent(hostId) + '/edit?update=orca')
      })
    }
  }, [enabled, hostId, notify, router, showActionToast, snapshot, t])
  return notify && enabled ? (
    <TransientToast message={message} action={action} bottomInset={bottom} />
  ) : null
}
