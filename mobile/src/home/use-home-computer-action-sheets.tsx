import { useQueryClient } from '@tanstack/react-query'
import { useCallback, type ReactNode } from 'react'
import { Alert } from 'react-native'
import { useCanRemove, useRemoveQuestion } from '../account/computers/use-account-computers'
import { ActionSheetModal } from '../components/sheets/ActionSheetModal'
import { ConfirmModal } from '../components/sheets/ConfirmModal'
import { removeHostAndCloseClient } from '../host-catalog/host-removal-lifecycle'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import { loadHostCatalog } from '../host-catalog/host-store'
import { getHostListActionSheetActions } from '../host-list-action-sheet-actions'
import { useOpenMobileHostEdit } from '../host-screen/identity/use-open-mobile-host-edit'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { triggerError, triggerMediumImpact } from '../platform/haptics/haptics'
import {
  useDisconnectHostClient,
  useForgetHostClient
} from '../transport/connection/host-client-hooks'
import { isPairingGone } from '../transport/connection/connection-health'
import { hostActionStatus, sameNetworkOnlyNote } from './apimes-host-action-detail'
import { classifyHomeHostConnection } from './home-host-connection-projection'
import { useSheetHost } from './use-home-computer-actions'
import type { MobileHomeData } from './use-mobile-home-data'

/** A computer's actions (connect, diagnostics, edit, remove) and the question before it is removed. */
export function useHomeComputerActionSheets(
  data: MobileHomeData,
  reconnectHost: (hostId: string) => Promise<void>
): { openHostActions: (host: HostCatalogEntry) => void; sheets: ReactNode } {
  const t = useMobileTranslation()
  const queryClient = useQueryClient()
  const openMobileHostEdit = useOpenMobileHostEdit()
  const disconnectHostClient = useDisconnectHostClient()
  const forgetHostClient = useForgetHostClient()
  const [actionTarget, setActionTarget] = useSheetHost(data.sortedHosts)
  const removable = useCanRemove(actionTarget)
  const [confirmRemove, setConfirmRemove] = useRemoveQuestion()
  const actionConnection = actionTarget ? classifyHomeHostConnection(actionTarget, data, t) : null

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

  const sheets = (
    <>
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
          hasEverConnected: actionTarget != null && data.hostLastConnected[actionTarget.id] != null,
          onDismiss: () => setActionTarget(null),
          removable,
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
    </>
  )
  return { openHostActions, sheets }
}
