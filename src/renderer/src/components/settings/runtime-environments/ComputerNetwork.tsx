import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { useEffect, useRef, useState } from 'react'
import { Network, WifiOff } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { desktopRequest } from './desktop-access'
import { DesktopRouteLabel } from './desktop-route-tag'
import { canMeasure, NetworkGesture } from './network-state'
import type { DesktopView, ProbeResult } from '../../../../../shared/apimes/desktop-remote'

type Device = NonNullable<DesktopView['devices']>[number]
type Route = 'peer' | 'relay'
export function ComputerNetwork({ devices, onClose }: { devices: Device[]; onClose: () => void }) {
  const t = useTranslate()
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
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          cancel()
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
        <div className="max-h-[60vh] overflow-y-auto scrollbar-sleek">
          {devices.map((device) => {
            const Icon = device.route ? Network : WifiOff
            const content = (
              <>
                <Icon className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-left" title={device.name}>
                  {device.name}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {device.route ? (
                    <DesktopRouteLabel route={device.route} />
                  ) : (
                    t('computers.offline', 'Offline')
                  )}
                </span>
              </>
            )
            const style = 'flex w-full items-center gap-2 rounded-md px-2 py-2 text-sm'
            return (
              <div key={device.id}>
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
                {id === device.id ? (
                  <div className="space-y-2 px-2 py-3">
                    <p className="text-xs text-muted-foreground">
                      {t(
                        'computers.traffic',
                        'Each test downloads up to 2 MiB via relay or 32 MiB via P2P, plus protocol overhead. Your route stays the same.'
                      )}
                    </p>
                    {(['relay', 'peer'] as const).map((route) => {
                      const result = results[route]
                      return (
                        <div key={route} className="flex items-center gap-3 text-xs">
                          <span className="w-12">
                            <DesktopRouteLabel route={route} />
                          </span>
                          <span role="status" className="flex-1 text-muted-foreground">
                            {running === route ? (
                              <span className="flex items-center gap-1">
                                <LoadingSpinner className="size-3" />
                                {t('computers.running', 'Testing…')}
                              </span>
                            ) : result === 'upgrade' ? (
                              t(
                                'computers.upgrade',
                                'Update the other computer to run a speed test.'
                              )
                            ) : result === 'busy' ? (
                              t('computers.busy', 'Connection busy. Try again later.')
                            ) : result === 'failed' ? (
                              route === 'peer' ? (
                                t('computers.peerFailed', 'P2P unavailable')
                              ) : (
                                t('computers.relayFailed', 'Relay test failed')
                              )
                            ) : result ? (
                              t('computers.result', '{{speed}} Mbps · {{latency}} ms', {
                                speed: result.mbps.toFixed(2),
                                latency: result.ms
                              })
                            ) : (
                              '—'
                            )}
                          </span>
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={!!running || !device.route}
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
        </div>
      </DialogContent>
    </Dialog>
  )
}
