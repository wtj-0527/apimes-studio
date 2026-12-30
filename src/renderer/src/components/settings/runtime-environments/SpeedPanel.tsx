import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { useEffect, useRef, useState } from 'react'
import type { DesktopPreferences, ProbeResult } from '../../../../../shared/apimes/desktop-remote'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { desktopRequest } from './desktop-access'
import { DesktopRouteLabel } from './desktop-route-tag'

type Route = 'peer' | 'relay'
/** `shared`: a teammate's computer, which the relay always reaches whatever this account's switch says. */
type SpeedTarget = { id: string; name: string; shared?: boolean }

export function SpeedPanel({
  targets,
  preferences
}: {
  targets: readonly SpeedTarget[]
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

  if (!targets.length) {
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
      {targets.map((target) => (
        <div key={target.id} className="space-y-2">
          {targets.length > 1 ? (
            <h5 className="truncate text-xs font-medium" title={target.name}>
              {target.name}
            </h5>
          ) : null}
          {(['relay', 'peer'] as const).map((route) => {
            const result = results[target.id]?.[route]
            const allowed = preferences[route] || (route === 'relay' && target.shared)
            return (
              <div key={route} className="flex items-center gap-3 text-xs">
                <span className="shrink-0">
                  <DesktopRouteLabel route={route} />
                </span>
                <span role="status" className="flex-1 text-muted-foreground">
                  {!allowed ? (
                    t('computers.disabled', 'Disabled')
                  ) : running?.id === target.id && running.route === route ? (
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
                  disabled={!allowed || !!running}
                  onClick={() => void measure(target.id, route)}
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
