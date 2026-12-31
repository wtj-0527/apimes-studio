import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import { useState } from 'react'
import { Laptop } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { computerName } from './computer-display'
import { desktopRequest, refreshDesktopAccess, removeComputer } from './desktop-access'
import { useDesktopFailure } from './desktop-failure'
import { DesktopRouteLabel } from './desktop-route-tag'
import { ServerStatusDot } from '../host-rows/ServerListRow'
import type { DesktopView } from '../../../../../shared/apimes/desktop-remote'

export function ControllingComputers({ access }: { access: DesktopView }) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [remove, setRemove] = useState('')
  const [error, setError] = useState<string>()
  const failure = useDesktopFailure(error)
  const devices = access.devices?.filter((d) => !d.environmentId) ?? []
  const removed = access.removed ?? []
  if (!devices.length && !removed.length) {
    return null
  }
  const device = devices.find((d) => d.id === remove)
  const fully = t(
    'desktopAccess.removeFully',
    'To cut it off completely, also delete it under My devices on the APIMes website and reset your password.'
  )
  const removeLabel = t('desktopAccess.remove', 'Remove')
  return (
    <div className="w-full space-y-2 border-t border-border pt-2">
      <h4 className="text-xs font-medium text-muted-foreground">
        {t('desktopAccess.devices', 'Computers that can control this computer')}
      </h4>
      {devices.map((d) => {
        const name = computerName(d.name, d.machineName, undefined, undefined, t)
        return (
          <div key={d.id} className="flex items-start gap-2">
            <Laptop aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1 text-sm">
              <div className="flex items-center gap-1.5">
                <ServerStatusDot tone={d.online ? 'success' : 'muted'} />
                <span className="truncate font-medium" title={name}>
                  {name}
                </span>
              </div>
              <div className="ms-3.5 wrap-anywhere text-xs text-muted-foreground">
                {d.online
                  ? t(
                      'auto.components.settings.RuntimeEnvironmentsPane.serverConnected',
                      'Connected'
                    )
                  : t('computers.offline', 'Offline')}
                {!d.online && d.lastConnectedAt ? (
                  <>
                    {' '}
                    ·{' '}
                    {t('auto.components.settings.serverList.lastSeen', 'Last seen {{when}}', {
                      when: new Date(d.lastConnectedAt).toLocaleString(locale, {
                        dateStyle: 'short',
                        timeStyle: 'short'
                      })
                    })}
                  </>
                ) : null}
                {d.online && d.route ? (
                  <>
                    {' '}
                    · <DesktopRouteLabel route={d.route} />
                  </>
                ) : null}
              </div>
            </div>
            <Button
              size="xs"
              className="-mt-0.5"
              variant="outline"
              onClick={() => {
                setError(undefined)
                setRemove(d.id)
              }}
            >
              {removeLabel}
            </Button>
          </div>
        )
      })}
      {removed.map((one) => (
        <div key={one.id} className="flex items-start gap-2">
          <Laptop aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1 text-sm">
            <div className="truncate font-medium" title={one.name}>
              {one.name || t('desktopAccess.unnamed', 'Computer with no name')}
            </div>
            <div className="wrap-anywhere text-xs text-muted-foreground">
              {one.unsure
                ? t(
                    'desktopAccess.unsure',
                    'It asked to connect, but may be a computer you removed. Allow it if you know it.'
                  )
                : t(
                    'desktopAccess.removedHere',
                    'You removed it. It can’t connect directly until you allow it here or it uses a pairing code.'
                  )}
            </div>
          </div>
          <Button
            size="xs"
            className="-mt-0.5"
            variant="outline"
            onClick={() => {
              setError(undefined)
              void desktopRequest({ action: 'allowComputer', id: one.id }).then((r) => {
                void refreshDesktopAccess()
                setError(r.error)
              })
            }}
          >
            {t('desktopAccess.allow', 'Allow')}
          </Button>
        </div>
      ))}
      {removed.some((one) => !one.unsure) ? (
        <p className="text-xs text-muted-foreground">{fully}</p>
      ) : null}
      {failure ? (
        <p role="alert" className="text-xs text-destructive">
          {failure}
        </p>
      ) : null}
      {device ? (
        <Dialog open onOpenChange={() => setRemove('')}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t('desktopAccess.removeTitle', 'Remove computer?')}</DialogTitle>
              <DialogDescription className="wrap-anywhere">
                {t('desktopAccess.confirm', 'All connections to {{name}} will close immediately.', {
                  name: computerName(device.name, device.machineName, undefined, undefined, t)
                })}{' '}
                {fully}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setRemove('')}>
                {t('desktopAccess.cancel', 'Cancel')}
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  setRemove('')
                  void removeComputer(device.deviceKey ?? '').then((r) => setError(r.error))
                }}
              >
                {removeLabel}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  )
}
