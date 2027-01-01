import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'
import { Tooltip, TooltipTrigger, TooltipContent } from '../ui/tooltip'
import { NetworkContent } from '../settings/runtime-environments/ComputerNetwork'
import { RouteIcon, routeName, statusOf } from '../settings/runtime-environments/desktop-route-tag'
import { useComputerDevices } from '../settings/runtime-environments/use-computer-devices'
import { useDesktopAccess } from '../settings/runtime-environments/desktop-access'
import { useSharedAgentRoutes } from '../settings/runtime-environments/use-shared-agent-routes'
import { useSharedBotHosts } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from './composition/status-bar-context-menu-policy'
const priority = ['peer', 'relay', 'direct', 'connecting', 'offline']
export function NetworkStatusSegment() {
  const t = useTranslate()
  const devices = useComputerDevices()
  const sharedAgents = useSharedAgentRoutes()
  const usesShared = useSharedBotHosts().length > 0
  const { preferences } = useDesktopAccess()
  const projects = useAppStoreKey('visibleWorkspaceHostIds')
  const bots = useAppStoreKey('botsVisibleHostIds')
  const selected = devices.filter((d) => {
    const host = toRuntimeExecutionHostId(d.environmentId)
    return projects?.includes(host) && bots?.includes(host)
  })
  const shown = (selected.length === 1 ? selected : devices).map((device) => ({
    name: device.name,
    route: statusOf(device)
  }))
  const [current] = (
    shown.length ? shown : sharedAgents.map(({ name, route }) => ({ name, route, site: undefined }))
  ).toSorted((a, b) => priority.indexOf(a.route) - priority.indexOf(b.route))
  if (!current && !(usesShared && preferences)) {
    return null
  }
  const route = current?.route ?? (preferences?.peer ? 'peer' : 'relay')
  const label = current
    ? `${current.name} · ${routeName(route, t)}`
    : t('computers.network', 'Network')
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
              aria-label={label}
              className="inline-flex cursor-pointer items-center rounded px-1 py-0.5 text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground"
            >
              <RouteIcon route={route} />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6}>
          {label}
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        side="top"
        onOpenAutoFocus={(event) => event.preventDefault()}
        align="end"
        sideOffset={6}
        collisionPadding={8}
        aria-label={t('computers.network', 'Network')}
        className="w-96 max-w-[calc(100vw-1rem)]"
      >
        <div className="p-3">
          <NetworkContent inPopover {...{ devices, sharedAgents, usesShared }} />
        </div>
      </PopoverContent>
    </Popover>
  )
}
