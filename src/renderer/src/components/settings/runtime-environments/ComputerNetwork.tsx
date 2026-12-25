import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { useEffect, useRef, useState } from 'react'
import { Switch } from '@/components/ui/switch'
import { toast } from 'sonner'
import { desktopRoutes, type DesktopCommand } from '../../../../../shared/apimes/desktop-remote'
import { connectRuntimeEnvironmentAndRecordStatus } from '../../status-bar/host-connections/runtime-environment-explicit-connect'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { desktopRequest, useDesktopAccess, refreshDesktopAccess } from './desktop-access'
import { DesktopRouteLabel, routeName, statusOf } from './desktop-route-tag'
import { canMeasure, NetworkGesture } from './network-state'
import type { DesktopView, ProbeResult } from '../../../../../shared/apimes/desktop-remote'

type Device = NonNullable<DesktopView['devices']>[number]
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

export function NetworkContent({ devices }: { devices: Device[] }) {
  const t = useTranslate()
  const { preferences } = useDesktopAccess()
  const outgoing = devices.some((d) => d.environmentId)
  const disabled = preferences && !desktopRoutes.some((route) => preferences[route])
  const hints = {
    direct: t('computers.lanHint', 'Same Wi-Fi or Tailscale; the fastest'),
    peer: t('computers.p2pHint', 'Direct across networks, without the relay'),
    relay: t('computers.relayHint', 'Reaches from any network; the fallback')
  }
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
  const [id, setId] = useState('')
  const [running, setRunning] = useState<Route>()
  const [results, setResults] = useState<Partial<Record<Route, ProbeResult>>>({})
  const active = useRef<string | null>(null)
  function cancel() {
    gesture.current.reset()
    if (active.current) {
      void desktopRequest({ action: 'cancelMeasure', token: active.current })
    }
    active.current = null
  }
  useEffect(() => cancel, [])
  async function measure(route: Route) {
    if (active.current) {
      return
    }
    const token = createNonSecureContextUuid()
    active.current = token
    setRunning(route)
    const result = await desktopRequest({ action: 'measure', id, route, token })
    if (active.current !== token) {
      return
    }
    active.current = null
    setRunning(undefined)
    setResults((previous) => ({ ...previous, [route]: result.probe ?? 'failed' }))
  }
  return (
    <div className="max-h-[min(70vh,var(--radix-popover-content-available-height,70vh)-2rem)] overflow-y-auto scrollbar-sleek">
      <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">
        {t('computers.current', 'Current path')}
      </h3>
      {devices.map((device) => {
        const content = (
          <>
            <span className="min-w-0 flex-1 truncate text-left" title={device.name}>
              {device.name}
            </span>
            <span className="flex shrink-0 text-muted-foreground">
              <DesktopRouteLabel icon route={statusOf(device)} />
            </span>
          </>
        )
        const style = 'flex w-full items-center gap-2 rounded-md px-2 py-2 text-sm'
        return (
          <div key={device.id}>
            <div className="flex items-center">
              <div className="min-w-0 flex-1">
                {canMeasure(device) ? (
                  <button
                    className={style}
                    onClick={() => {
                      if (!active.current && gesture.current.tap(device, performance.now())) {
                        setId(device.id)
                        setResults({})
                      }
                    }}
                  >
                    {content}
                  </button>
                ) : (
                  <div className={style}>{content}</div>
                )}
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
            {id === device.id && preferences ? (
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
                {(['relay', 'peer'] as const).map((route) => {
                  const result = results[route]
                  return (
                    <div key={route} className="flex items-center gap-3 text-xs">
                      <span className="shrink-0">
                        <DesktopRouteLabel route={route} />
                      </span>
                      <span role="status" className="flex-1 text-muted-foreground">
                        {!preferences[route] ? (
                          t('computers.disabled', 'Disabled')
                        ) : running === route ? (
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
                        disabled={!preferences[route] || !!running || !device.route}
                        onClick={() => void measure(route)}
                      >
                        {result
                          ? t('computers.again', 'Retest')
                          : t('computers.test', 'Test speed')}
                      </Button>
                    </div>
                  )
                })}
              </div>
            ) : null}
          </div>
        )
      })}

      {outgoing && preferences ? (
        <div className="mt-2 border-t pt-3">
          <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">
            {t('computers.allowed', 'Allowed routes')}
          </h3>
          {desktopRoutes.map((route) => (
            <label className="flex items-center gap-3 px-2 py-2 text-sm" key={route}>
              <span className="min-w-0 flex-1">
                <DesktopRouteLabel icon route={route} />
                <span className="block pl-5 text-xs text-muted-foreground">{hints[route]}</span>
              </span>
              <Switch
                checked={preferences[route]}
                aria-label={routeName(route, t)}
                onCheckedChange={(allowed) => void apply({ action: 'setRoute', route, allowed })}
              />
            </label>
          ))}
        </div>
      ) : null}
    </div>
  )
}
