import { useOpenMobileAutomations } from '../automations/use-open-mobile-automations'
import { PickerModal } from '../components/sheets/PickerModal'
import type { HostProfile } from '../host-catalog/host-profile'
import { useConnectedHostPicker } from '../host-catalog/selection/use-connected-host-picker'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { HomeHostConnections } from './home-host-connection-projection'

/** Home's + on Automations: creates on the computer in scope, or asks which connected one. */
export function useHomeNewAutomation(
  connectedHosts: HostProfile[],
  scopeHostId: string | null,
  connections: HomeHostConnections
) {
  const t = useMobileTranslation()
  const openMobileAutomations = useOpenMobileAutomations()
  const hosts = scopeHostId
    ? connectedHosts.filter((host) => host.id === scopeHostId)
    : connectedHosts
  const picker = useConnectedHostPicker(hosts, connections)
  return {
    available: hosts.length > 0,
    create: () => picker.pickHost((hostId) => openMobileAutomations(hostId, { create: true })),
    sheet: (
      <PickerModal
        title={t('home.automationsTab.newOn', 'New automation on')}
        {...picker.pickerProps}
      />
    )
  }
}
