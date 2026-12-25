import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useEffect, useMemo, useState } from 'react'
import {
  Monitor,
  ChevronsUpDown,
  Check,
  FolderPlus,
  Network,
  MonitorSmartphone
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { useTranslate } from '@/i18n/use-translate'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useThisComputerName } from '../../machine-identity/use-published-machine-name'
import { ServerRowTag, ServerStatusDot } from '../../settings/host-rows/ServerListRow'
import { ComputerNetwork } from '../../settings/runtime-environments/ComputerNetwork'
import { DesktopRouteLabel } from '../../settings/runtime-environments/desktop-route-tag'
import { useComputerDevices } from '../../settings/runtime-environments/use-computer-devices'
import { RuntimeEnvironmentSwitchDialog } from '../../settings/runtime-environments/catalog/runtime-environment-dialogs'
import { useSwitchDefault } from '../../settings/runtime-environments/catalog/use-runtime-environment-connection-actions'
import { LOCAL_RUNTIME_VALUE } from '../../settings/runtime-environments/catalog/runtime-environment-selection'
import { SidebarHostOptions } from '../worktree-list/listing/SavedHostScopeWidenGate'
import type { SidebarHostOption } from '../worktree-list/controls/sidebar-host-options'
import {
  computerHosts,
  computerDefaultValue,
  computerSelection,
  selectComputer
} from './computer-selection'

export function ComputerSwitcher({ compact = false }: { compact?: boolean }) {
  return (
    <SidebarHostOptions>
      {(hosts) => <ComputerPicker compact={compact} hostOptions={hosts} />}
    </SidebarHostOptions>
  )
}
function ComputerPicker({
  compact,
  hostOptions
}: {
  compact: boolean
  hostOptions: SidebarHostOption[]
}) {
  const repos = useAppStoreKey('repos')
  const environments = useAppStoreKey('runtimeEnvironments')
  const hosts = useMemo(
    () => computerHosts(hostOptions, environments, repos),
    [hostOptions, environments, repos]
  )
  const hydrated = useAppStoreKey('runtimeEnvironmentCatalogHydrated')
  const sshReady = useAppStoreKey('sshTargetsHydrated')
  const projects = useAppStoreKey('visibleWorkspaceHostIds')
  const bots = useAppStoreKey('botsVisibleHostIds')
  useEffect(() => {
    if (
      !isWebClientLocation() &&
      hydrated &&
      sshReady &&
      hosts.length === 1 &&
      computerSelection(hosts, projects, bots) === hosts[0]?.id
    ) {
      selectComputer(hosts, null, appStoreActions)
    }
  }, [hosts, hydrated, sshReady, projects, bots])
  if (isWebClientLocation() || hosts.length < 2) {
    return null
  }
  const current = hostOptions.find((h) => h.kind === 'runtime' && h.presence === 'active')
  return (
    <ComputerMenu
      active={current ? computerDefaultValue(current) : LOCAL_RUNTIME_VALUE}
      hosts={hosts}
      compact={compact}
    />
  )
}

function ComputerMenu({
  hosts,
  compact,
  active
}: {
  active: string | null
  hosts: SidebarHostOption[]
  compact: boolean
}) {
  const t = useTranslate()
  const devices = useComputerDevices()
  const localName = useThisComputerName()
  const projects = useAppStoreKey('visibleWorkspaceHostIds')
  const bots = useAppStoreKey('botsVisibleHostIds')

  const selected = computerSelection(hosts, projects, bots)
  const [network, setNetwork] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [switchingValue, setSwitchingValue] = useState<string | null>(null)
  const [switchError, setSwitchError] = useState<string | null>(null)
  const mountedRef = useMountedRef()
  const byId = new Map(devices.map((d) => [d.environmentId, d]))
  const rows = hosts.map((host) => {
    const value = computerDefaultValue(host)
    const device = value ? byId.get(value) : undefined
    const name = host.kind === 'local' ? localName || host.label : (device?.name ?? host.label)
    return {
      host,
      value,
      name,
      route: device?.route,
      online: host.kind === 'local' || !!device?.route || host.health === 'available'
    }
  })
  const getEnvironmentLabel = (value: string) =>
    rows.find((row) => row.value === value)?.name ?? value
  const switchDefault = useSwitchDefault({
    mountedRef,
    allowLocalRuntime: true,
    setActiveRuntimeEnvironmentPreference: appStoreActions.setActiveRuntimeEnvironmentPreference,
    getEnvironmentLabel,
    setSwitchingValue,
    setSwitchError
  })
  const current = rows.find((row) => row.host.id === selected)
  const all = t('computers.all', 'All computers')
  const title =
    selected === 'all'
      ? all
      : typeof selected === 'number'
        ? t('computers.count', '{{total}} computers', { total: selected })
        : (current?.name ?? t('computers.custom', 'Custom'))
  const online = t('computers.online', 'Online')
  const offline = t('computers.offline', 'Offline')
  const check = <Check className="ms-auto size-4 shrink-0" />
  const close = () => {
    if (!switchingValue) {
      setPending(null)
      setSwitchError(null)
    }
  }
  return (
    <>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={title}
                className={
                  compact
                    ? 'relative mt-2 flex size-8 shrink-0 self-center items-center justify-center rounded-md hover:bg-accent'
                    : 'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium tracking-tight text-worktree-sidebar-foreground hover:bg-worktree-sidebar-foreground/8'
                }
              >
                <Monitor className="size-4 shrink-0" strokeWidth={1.75} />
                {compact && current ? (
                  <span className="absolute flex end-1 top-1 rounded-full ring-2 ring-sidebar">
                    <ServerStatusDot tone={current.online ? 'success' : 'muted'} />
                  </span>
                ) : null}
                {!compact ? (
                  <>
                    <span className="min-w-0 truncate">{title}</span>
                    {current ? (
                      <ServerStatusDot tone={current.online ? 'success' : 'muted'} />
                    ) : null}
                    <ChevronsUpDown className="ms-auto size-4 shrink-0 text-muted-foreground" />
                  </>
                ) : null}
              </button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>
            {title}
            {current ? ` · ${current.online ? online : offline}` : ''}
          </TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="start" side={compact ? 'right' : 'bottom'} className="w-72">
          <DropdownMenuItem onSelect={() => selectComputer(hosts, null, appStoreActions)}>
            <MonitorSmartphone />
            {all}
            {selected === 'all' ? check : null}
          </DropdownMenuItem>
          {rows.map(({ host, value, name, route, online: connected }) => (
            <DropdownMenuItem
              key={host.id}
              title={name}
              onSelect={() => selectComputer(hosts, host.id, appStoreActions)}
            >
              <span className="flex w-4 shrink-0 justify-center">
                <ServerStatusDot tone={connected ? 'success' : 'muted'} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate">{name}</span>
                  {host.kind === 'local' ? (
                    <ServerRowTag>{t('computers.local', 'Local')}</ServerRowTag>
                  ) : null}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {connected ? online : offline}
                  {route ? (
                    <>
                      {' '}
                      · <DesktopRouteLabel route={route} />
                    </>
                  ) : null}
                </span>
              </span>
              {value === active ? (
                <ServerRowTag>
                  {t('auto.components.settings.serverList.defaultChip', 'Default')}
                </ServerRowTag>
              ) : null}
              {selected === host.id ? check : null}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <FolderPlus />
              {t('computers.new', 'Create new projects on')}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-56" scrollable>
              {rows.map(({ host, value, name }) =>
                value ? (
                  <DropdownMenuItem
                    key={host.id}
                    title={name}
                    onSelect={() => {
                      if (value !== active) {
                        setPending(value)
                      }
                    }}
                  >
                    <Monitor />
                    <span className="truncate">{name}</span>
                    {value === active ? check : null}
                  </DropdownMenuItem>
                ) : null
              )}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {devices.length ? (
            <DropdownMenuItem onSelect={() => setNetwork(true)}>
              <Network />
              {t('computers.openNetwork', 'Network…')}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {network ? <ComputerNetwork devices={devices} onClose={() => setNetwork(false)} /> : null}
      {pending ? (
        <RuntimeEnvironmentSwitchDialog
          pendingSwitchValue={pending}
          switchingValue={switchingValue}
          switchError={switchError}
          getEnvironmentLabel={getEnvironmentLabel}
          onCloseAutoFocus={() => {}}
          onOpenChange={(open) => {
            if (!open) {
              close()
            }
          }}
          onCancel={close}
          onConfirm={() => {
            void switchDefault(pending).then((ok) => {
              if (ok) {
                setPending(null)
              }
            })
          }}
        />
      ) : null}
    </>
  )
}
