import { SpeedCooldowns } from '#shared/apimes/speed-cooldowns'
import { createNonSecureContextUuid } from '#shared/identifiers/non-secure-context-uuid'
import { useEffect, useRef, useState } from 'react'
import type { DesktopPreferences, ProbeResult } from '#shared/apimes/desktop-remote'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { desktopRequest } from './desktop-access'
import { DesktopRouteLabel } from './desktop-route-tag'

type Route = 'peer' | 'relay'
/** `shared`: a teammate's computer, which the relay always reaches whatever this account's switch says. */
type MeasuredDevice = { id: string; name: string; shared?: boolean }

function startCooldown(id: string, route: Route) {
  const now = performance.now()
  return (previous: SpeedCooldowns) => previous.start(id, route, now)
}

export function SpeedPanel({
  devices,
  preferences
}: {
  devices: readonly MeasuredDevice[]
  preferences: DesktopPreferences
}) {
  const t = useTranslate()
  const [running, setRunning] = useState<{ id: string; route: Route }>()
  const [results, setResults] = useState<Record<string, Partial<Record<Route, ProbeResult>>>>({})
  const active = useRef<string | null>(null)
  const [cooldowns, setCooldowns] = useState(() => new SpeedCooldowns())
  const waiting = cooldowns.waiting
  useEffect(() => {
    function tick() {
      const now = performance.now()
      setCooldowns((old) => old.tick(now))
    }
    if (!waiting) {
      return
    }
    return installWindowVisibilityInterval({
      run: tick,
      intervalMs: 1000
    })
  }, [waiting])
  function cancel() {
    if (active.current) {
      void desktopRequest({ action: 'cancelMeasure', token: active.current })
    }
    active.current = null
  }
  useEffect(() => cancel, [])
  async function measure(id: string, route: Route) {
    if (active.current || cooldowns.remaining(id, route) > 0) {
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
    setCooldowns(startCooldown(id, route))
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
          {(['peer', 'relay'] as const).map((route) => {
            const wait = running ? 0 : cooldowns.remaining(device.id, route)
            const result = results[device.id]?.[route]
            const allowed = preferences[route] || (route === 'relay' && device.shared)
            return (
              <div key={route} className="flex items-center gap-3 text-xs">
                <span className="shrink-0">
                  <DesktopRouteLabel route={route} />
                </span>
                <span role="status" className="flex-1 text-muted-foreground">
                  {!allowed ? (
                    route === 'relay' ? (
                      t('computers.relayOff', 'Premium Relay is off')
                    ) : (
                      t('computers.disabled', 'Disabled')
                    )
                  ) : running?.id === device.id && running.route === route ? (
                    <span className="flex items-center gap-1">
                      <LoadingSpinner className="size-3" />
                      {t('computers.running', 'Testing…')}
                    </span>
                  ) : result === 'upgrade' ? (
                    t('computers.upgradeStudio', 'Update APIMes Studio on the other computer')
                  ) : result === 'busy' ? (
                    t('computers.busy', 'Connection busy. Try again later.')
                  ) : result === 'failed' ? (
                    route === 'peer' ? (
                      t('computers.peerFailed', 'P2P unavailable')
                    ) : (
                      t(
                        'computers.relayDown',
                        'Premium Relay can’t be reached right now. Try again later.'
                      )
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
                  disabled={!allowed || !!running || wait > 0}
                  onClick={() => void measure(device.id, route)}
                >
                  {wait > 0
                    ? t('computers.wait', 'Test again in {{seconds}}s', { seconds: wait })
                    : result
                      ? t('computers.again', 'Retest')
                      : t('computers.test', 'Test speed')}
                </Button>
              </div>
            )
          })}
        </div>
      ))}
      {devices.some((device) => !device.shared) ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'computers.relayLimit',
            'We limit Premium Relay between your computers to 3 Mbps, about 0.3 MB/s in a test. The line itself may be faster.'
          )}
        </p>
      ) : null}
    </div>
  )
}
