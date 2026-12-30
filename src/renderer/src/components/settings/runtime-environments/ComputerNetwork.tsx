import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { useEffect, useRef, useState } from 'react'
import { Switch } from '@/components/ui/switch'
import { toast } from 'sonner'
import {
  desktopRoutes,
  type DesktopCommand,
  type DesktopPreferences,
  type DesktopRoute,
  type ProbeResult
} from '../../../../../shared/apimes/desktop-remote'
import { connectRuntimeEnvironmentAndRecordStatus } from '../../../runtime/hosts/connections/runtime-environment-explicit-connect'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { desktopRequest, useDesktopAccess, refreshDesktopAccess } from './desktop-access'
import {
  DesktopRouteLabel,
  routeName,
  statusOf,
  type Device,
  type NetworkStatus
} from './desktop-route-tag'
import type { SharedAgentRoute } from './use-shared-agent-routes'
import { canMeasure, NetworkGesture } from './network-state'

type Route = 'peer' | 'relay'
export function ComputerNetwork({ devices, onClose }: { devices: Device[]; onClose: () => void }) {
  const t = useTranslate()
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent
        onOpenAutoFocus={(e) => e.preventDefault()}
        className="sm:max-w-md"
        aria-describedby={undefined}
      >
        <DialogTitle>{t('computers.network', 'Network')}</DialogTitle>
        <NetworkContent devices={devices} />
      </DialogContent>
    </Dialog>
  )
}

export function NetworkContent({
  devices,
  sharedAgents,
  sharesAgents = false,
  inPopover = false
}: {
  devices: Device[]
  sharedAgents?: readonly SharedAgentRoute[]
  sharesAgents?: boolean
  inPopover?: boolean
}) {
  const t = useTranslate()
  const { preferences } = useDesktopAccess()
  const outgoing = devices.some((d) => d.environmentId)
  const routes = outgoing || sharesAgents ? desktopRoutes : []
  const inUse = new Set<NetworkStatus>([
    ...devices.map(statusOf),
    ...(sharedAgents ?? []).map((agent) => agent.route)
  ])
  // These two switches are for this account's computers alone; a share goes on using the route.
  const sharesStillUse = (route: DesktopRoute, allowed: DesktopPreferences) =>
    outgoing &&
    sharesAgents &&
    !allowed[route] &&
    (route === 'relay' || (route === 'direct' && allowed.peer))
  // Between two accounts only the P2P switch does anything: it finds the LAN by itself, and Relay stays on.
  const fixedState = (route: DesktopRoute, peerAllowed: boolean) =>
    route === 'relay'
      ? t('computers.alwaysOn', 'Always on')
      : peerAllowed
        ? t('computers.withPeer', 'On with P2P')
        : t('computers.disabled', 'Disabled')
  const hasPaths = devices.length > 0 || !!sharedAgents?.length
  const disabled = preferences && !desktopRoutes.some((route) => preferences[route])
  async function apply(command: DesktopCommand) {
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
  const gesture = useRef(new NetworkGesture())
  const [expanded, setExpanded] = useState(false)
  function tapPeer() {
    if (gesture.current.tap(performance.now())) {
      setExpanded((value) => !value)
    }
  }
  return (
    <div className="max-h-[min(70vh,var(--radix-popover-content-available-height,70vh)-2rem)] overflow-y-auto scrollbar-sleek">
      {hasPaths ? (
        <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">
          {t('computers.current', 'Current path')}
        </h3>
      ) : null}
      {devices.map((device) => {
        return (
          <div key={device.id}>
            <div className="flex items-center">
              <div className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate text-left" title={device.name}>
                  {device.name}
                </span>
                <span className="flex shrink-0 text-muted-foreground">
                  <DesktopRouteLabel icon route={statusOf(device)} />
                </span>
              </div>
              {device.offerReconnect ? (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => void apply({ action: 'reconnect', id: device.id })}
                >
                  {t('computers.reconnect', 'Reconnect')}
                </Button>
              ) : null}
            </div>
            {device.offerReconnect ? (
              <p className="px-2 text-xs text-muted-foreground">
                {t(
                  'computers.reconnectHint',
                  'Reconnecting briefly disconnects you to try the newly enabled route first.'
                )}
              </p>
            ) : null}
            {device.environmentId && statusOf(device) === 'offline' ? (
              <p className="px-2 text-xs text-muted-foreground">
                {disabled
                  ? t('computers.allOff', 'All routes are disabled')
                  : t('computers.unreachable', 'Couldn’t connect using the allowed routes.')}
              </p>
            ) : null}
          </div>
        )
      })}

      {sharedAgents?.map((agent) => (
        <div key={agent.id} className="flex items-center gap-2 px-2 py-2 text-sm">
          <span className="min-w-0 flex-1 truncate" title={agent.name}>
            {agent.name}
          </span>
          <span className="flex shrink-0 text-muted-foreground">
            <DesktopRouteLabel icon route={agent.route} />
          </span>
        </div>
      ))}

      {routes.length > 0 && preferences ? (
        <div className={hasPaths ? 'mt-2 border-t pt-3' : undefined}>
          <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">
            {t('computers.allowed', 'Allowed routes')}
          </h3>
          {routes.map((route) => (
            <div key={route}>
              <div className="flex items-center gap-3 px-2 py-2 text-sm">
                <span
                  className="flex min-w-0 flex-1 select-none"
                  onClick={inPopover && outgoing && route === 'peer' ? tapPeer : undefined}
                >
                  <DesktopRouteLabel icon route={route} />
                  {inUse.has(route) ? (
                    <span className="ml-2 self-center text-xs text-muted-foreground">
                      {t('computers.inUse', 'In use')}
                    </span>
                  ) : null}
                </span>
                {outgoing || route === 'peer' ? (
                  <Switch
                    checked={preferences[route]}
                    aria-label={routeName(route, t)}
                    onCheckedChange={(allowed) =>
                      void apply({ action: 'setRoute', route, allowed })
                    }
                  />
                ) : (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {fixedState(route, preferences.peer)}
                  </span>
                )}
              </div>
              {sharesStillUse(route, preferences) ? (
                <p className="px-2 pb-1 text-xs text-muted-foreground">
                  {t('computers.sharesStillUse', 'Shared bots can still use this route.')}
                </p>
              ) : null}
              {route === 'peer' && expanded ? (
                <SpeedPanel devices={devices.filter(canMeasure)} preferences={preferences} />
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function SpeedPanel({
  devices,
  preferences
}: {
  devices: Device[]
  preferences: DesktopPreferences
}) {
  const t = useTranslate()
  const [running, setRunning] = useState<{ id: string; route: Route }>()
  const [results, setResults] = useState<Record<string, Partial<Record<Route, ProbeResult>>>>({})
  const active = useRef<string | null>(null)
  function cancel() {
    if (active.current) {
      void desktopRequest({ action: 'cancelMeasure', token: active.current })
    }
    active.current = null
  }
  useEffect(() => cancel, [])
  async function measure(id: string, route: Route) {
    if (active.current) {
      return
    }
    const token = createNonSecureContextUuid()
    active.current = token
    setRunning({ id, route })
    const result = await desktopRequest({ action: 'measure', id, route, token })
    if (active.current !== token) {
      return
    }
    active.current = null
    setRunning(undefined)
    setResults((previous) => ({
      ...previous,
      [id]: { ...previous[id], [route]: result.probe ?? 'failed' }
    }))
  }

  if (!devices.length) {
    return (
      <p role="status" className="px-2 py-2 text-xs text-muted-foreground">
        {t('computers.speedOffline', 'Connect to a computer to test speed.')}
      </p>
    )
  }
  return (
    <div className="space-y-2 px-2 py-3">
      <h4 className="text-xs font-medium">
        {t('computers.speedTitle', 'Transfer speed between computers')}
      </h4>
      <p className="text-xs text-muted-foreground">
        {t(
          'computers.traffic',
          'Download speed from the other computer to this one, not your broadband speed. Testing won’t change your current route.'
        )}
      </p>
      {devices.map((device) => (
        <div key={device.id} className="space-y-2">
          {devices.length > 1 ? (
            <h5 className="truncate text-xs font-medium" title={device.name}>
              {device.name}
            </h5>
          ) : null}
          {(['relay', 'peer'] as const).map((route) => {
            const result = results[device.id]?.[route]
            return (
              <div key={route} className="flex items-center gap-3 text-xs">
                <span className="shrink-0">
                  <DesktopRouteLabel route={route} />
                </span>
                <span role="status" className="flex-1 text-muted-foreground">
                  {!preferences[route] ? (
                    t('computers.disabled', 'Disabled')
                  ) : running?.id === device.id && running.route === route ? (
                    <span className="flex items-center gap-1">
                      <LoadingSpinner className="size-3" />
                      {t('computers.running', 'Testing…')}
                    </span>
                  ) : result === 'upgrade' ? (
                    t('computers.upgrade', 'Update the other computer to run a speed test.')
                  ) : result === 'busy' ? (
                    t('computers.busy', 'Connection busy. Try again later.')
                  ) : result === 'failed' ? (
                    route === 'peer' ? (
                      t('computers.peerFailed', 'P2P unavailable')
                    ) : (
                      t('computers.relayFailed', 'Relay test failed')
                    )
                  ) : result ? (
                    t('computers.result', '{{speed}} MB/s · {{latency}} ms', {
                      speed: (result.mbps / 8).toFixed(result.mbps < 0.8 ? 2 : 1),
                      latency: result.ms
                    })
                  ) : (
                    '—'
                  )}
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!preferences[route] || !!running}
                  onClick={() => void measure(device.id, route)}
                >
                  {result ? t('computers.again', 'Retest') : t('computers.test', 'Test speed')}
                </Button>
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
