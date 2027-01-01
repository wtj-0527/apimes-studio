import { useRef, useState } from 'react'
import {
  desktopRoutes,
  type DesktopPreferences,
  type DesktopRoute
} from '../../../../../shared/apimes/desktop-remote'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useDesktopAccess } from './desktop-access'
import { DesktopRouteLabel, statusOf, type Device, type NetworkStatus } from './desktop-route-tag'
import { RouteSwitch, useNetworkCommand } from './RouteSwitch'
import { SpeedPanel } from './SpeedPanel'
import type { SharedAgentRoute } from './use-shared-agent-routes'
import { canMeasure, NetworkGesture } from './network-state'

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
  usesShared = false,
  inPopover = false
}: {
  devices: Device[]
  sharedAgents?: readonly SharedAgentRoute[]
  /** Whether this account uses an agent that a teammate shares; one it shares out shows nowhere here. */
  usesShared?: boolean
  inPopover?: boolean
}) {
  const t = useTranslate()
  const { preferences } = useDesktopAccess()
  const outgoing = devices.some((d) => d.environmentId)
  const routes = outgoing || usesShared ? desktopRoutes : []
  const apply = useNetworkCommand()
  const inUse = new Set<NetworkStatus>([
    ...devices.map(statusOf),
    ...(sharedAgents ?? []).map((agent) => agent.route)
  ])
  // These two switches are for this account's computers alone; a share goes on using the route.
  const sharesStillUse = (route: DesktopRoute, allowed: DesktopPreferences) =>
    outgoing &&
    usesShared &&
    !allowed[route] &&
    (route === 'relay' || (route === 'direct' && allowed.peer))
  const hasPaths = devices.length > 0 || !!sharedAgents?.length
  const disabled = preferences && !desktopRoutes.some((route) => preferences[route])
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
                <span className="flex min-w-0 flex-1 select-none">
                  <DesktopRouteLabel
                    icon
                    route={route}
                    onLabelClick={inPopover && route === 'peer' ? tapPeer : undefined}
                  />
                  {inUse.has(route) ? (
                    <span className="ml-2 self-center text-xs text-muted-foreground">
                      {t('computers.inUse', 'In use')}
                    </span>
                  ) : null}
                </span>
                <RouteSwitch route={route} preferences={preferences} sharedOnly={!outgoing} />
              </div>
              {sharesStillUse(route, preferences) ? (
                <p className="px-2 pb-1 text-xs text-muted-foreground">
                  {t('computers.sharesStillUse', 'Shared bots can still use this route.')}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {expanded && preferences && routes.length > 0 ? (
        <div className="mt-2 border-t pt-3">
          <SpeedPanel
            devices={[
              ...devices.filter(canMeasure),
              ...(sharedAgents ?? []).map(({ id, name }) => ({ id, name, shared: true }))
            ]}
            preferences={preferences}
          />
        </div>
      ) : null}
    </div>
  )
}
