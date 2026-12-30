import { toast } from 'sonner'
import type {
  DesktopCommand,
  DesktopPreferences,
  DesktopRoute
} from '../../../../../shared/apimes/desktop-remote'
import { connectRuntimeEnvironmentAndRecordStatus } from '../../../runtime/hosts/connections/runtime-environment-explicit-connect'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { desktopRequest, refreshDesktopAccess } from './desktop-access'
import { routeName } from './desktop-route-tag'

export function useNetworkCommand() {
  const t = useTranslate()
  return async (command: DesktopCommand) => {
    const result = await desktopRequest(command)
    if (!result.enabled || result.error) {
      toast.error(t('computers.changeFailed', 'Couldn’t save network settings.'))
    }
    for (const environment of result.reconnect ?? []) {
      void connectRuntimeEnvironmentAndRecordStatus(environment, 45000).finally(
        refreshDesktopAccess
      )
    }
    await refreshDesktopAccess()
  }
}

/** One route's switch. Between two accounts only P2P is a choice: it finds the LAN by itself, and Relay stays on. */
export function RouteSwitch({
  route,
  preferences,
  sharedOnly = false
}: {
  route: DesktopRoute
  preferences: DesktopPreferences
  sharedOnly?: boolean
}) {
  const t = useTranslate()
  const apply = useNetworkCommand()
  const label = routeName(route, t)
  if (!sharedOnly || route === 'peer') {
    return (
      <Switch
        checked={preferences[route]}
        aria-label={label}
        onCheckedChange={(allowed) => void apply({ action: 'setRoute', route, allowed })}
      />
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <Switch disabled checked={route === 'relay' || preferences.peer} aria-label={label} />
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {route === 'relay'
          ? t('computers.alwaysOn', 'Always on')
          : t('computers.withPeer', 'On with P2P')}
      </TooltipContent>
    </Tooltip>
  )
}
