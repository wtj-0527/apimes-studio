import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'
import { Tooltip, TooltipTrigger, TooltipContent } from '../ui/tooltip'
import { NetworkContent } from '../settings/runtime-environments/ComputerNetwork'
import { RouteIcon, routeName, statusOf } from '../settings/runtime-environments/desktop-route-tag'
import { useComputerDevices } from '../settings/runtime-environments/use-computer-devices'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from './composition/status-bar-context-menu-policy'
const priority = ['peer', 'relay', 'direct', 'connecting', 'offline']
export function NetworkStatusSegment() {
  const t = useTranslate()
  const devices = useComputerDevices()
  const projects = useAppStoreKey('visibleWorkspaceHostIds')
  const bots = useAppStoreKey('botsVisibleHostIds')
  const selected = devices.filter((d) => {
    if (!d.environmentId) {
      return false
    }
    const host = toRuntimeExecutionHostId(d.environmentId)
    return projects?.includes(host) && bots?.includes(host)
  })
  const inbound = devices.filter((d) => !d.environmentId)
  const summary =
    projects?.length === 1 &&
    projects[0] === 'local' &&
    bots?.length === 1 &&
    bots[0] === 'local' &&
    inbound.length
      ? inbound
      : devices
  const current =
    selected.length === 1
      ? selected[0]
      : summary.toSorted((a, b) => priority.indexOf(statusOf(a)) - priority.indexOf(statusOf(b)))[0]
  if (!current) {
    return null
  }
  const route = statusOf(current)
  const label = `${current.name} · ${routeName(route, t)}`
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
          <NetworkContent inPopover devices={devices} />
        </div>
      </PopoverContent>
    </Popover>
  )
}
