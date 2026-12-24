import { useState, useEffect } from 'react'
import { Check, Copy, Loader2, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import { useCopyConfirmation } from '@/hooks/clipboard/use-copy-confirmation'
import { useTranslate } from '@/i18n/use-translate'
import { computerName } from './computer-display'
import { desktopRequest } from './desktop-access'
import { useDesktopFailure } from './desktop-failure'
import { RenewStudio } from './desktop-renew'
import type { DesktopView } from '../../../../../shared/apimes/desktop-remote'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'

export function DesktopPanel({
  access,
  children
}: {
  access: DesktopView
  children: React.ReactNode
}) {
  const t = useTranslate()
  const [started, start] = useState(!access.trial)
  const [view, setView] = useState<DesktopView>()
  const { beginCopy, message, statusRegion } = useCopyConfirmation()
  const [copied, setCopied] = useState('')
  const [remove, setRemove] = useState('')
  const [failed, setFailed] = useState(false)
  const devices = access.devices?.filter((d) => !d.environmentId) ?? []
  const device = devices.find((d) => d.id === remove)
  const error = access.error ?? view?.error
  const failure = useDesktopFailure(error)
  const code = view?.invite?.code
  useEffect(() => {
    if (!started || access.error) {
      return
    }
    let disposed = false,
      pending = false
    async function refresh() {
      if (pending) {
        return
      }
      pending = true
      const next = await desktopRequest({ action: 'create' })
      pending = false
      if (!disposed) {
        setView(next)
      }
    }
    void refresh()
    const stop = installWindowVisibilityInterval({ run: () => void refresh(), intervalMs: 2000 })
    return () => {
      disposed = true
      stop()
    }
  }, [started, access.error])
  async function copyPairingCode(value: string) {
    const confirm = beginCopy()
    try {
      await window.api.ui.writeClipboardText(value)
      setCopied(value)
      setFailed(false)
      confirm(t('auto.components.editor.CheckRunCopyButton.copied', 'Copied'))
    } catch {
      setFailed(true)
    }
  }
  const removeLabel = t('desktopAccess.remove', 'Remove')
  return (
    <>
      {error === 'studio_plan_required' ? (
        <RenewStudio />
      ) : !started ? (
        <div className="space-y-2">
          <p className="text-sm">
            {t('desktopAccess.trial', 'Generating a code starts your Studio trial.')}
          </p>
          <Button size="sm" onClick={() => start(true)}>
            {t('desktopAccess.generate', 'Generate pairing code')}
          </Button>
        </div>
      ) : failure ? (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      ) : code ? (
        <div className="space-y-2">
          <Button
            variant="outline"
            size="sm"
            className="h-auto w-full whitespace-normal break-all"
            aria-label={t(
              'auto.components.settings.MobilePane.copyPairingCode',
              'Copy pairing code'
            )}
            onClick={() => void copyPairingCode(code)}
          >
            <span className="min-w-0 flex-1 py-1 text-left font-mono text-xs leading-tight">
              {code}
            </span>
            {message && copied === code ? (
              <Check className="size-3.5 shrink-0 text-status-success" />
            ) : (
              <Copy className="size-3.5 shrink-0" />
            )}
          </Button>
          {statusRegion}
          <p className="text-xs text-muted-foreground">
            {t(
              'desktopAccess.refresh',
              'The pairing code refreshes automatically. A copied code works for up to 10 minutes.'
            )}
          </p>
          {failed ? (
            <p role="alert" className="text-xs text-destructive">
              {t('auto.components.settings.MobilePane.711231348f', 'Failed to copy pairing code')}
            </p>
          ) : null}
        </div>
      ) : (
        <Loader2 className="size-4 animate-spin" />
      )}
      {devices.length ? (
        <div className="space-y-2">
          <h4 className="text-sm font-medium">
            {t('desktopAccess.devices', 'Connected computers')}
          </h4>
          {devices.map((d) => (
            <div key={d.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 wrap-anywhere">{computerName(d.name)}</span>
              <Button size="xs" variant="outline" onClick={() => setRemove(d.id)}>
                {removeLabel}
              </Button>
            </div>
          ))}
        </div>
      ) : null}
      {device ? (
        <Dialog open onOpenChange={() => setRemove('')}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t('desktopAccess.removeTitle', 'Remove computer?')}</DialogTitle>
              <DialogDescription className="wrap-anywhere">
                {t('desktopAccess.confirm', 'All connections to {{name}} will close immediately.', {
                  name: computerName(device.name)
                })}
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
                  void desktopRequest({ action: 'revoke', id: device.id }).then((r) => {
                    if (r.error) {
                      setView(r)
                    }
                  })
                }}
              >
                {removeLabel}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
      <details className="group border-t border-border pt-3">
        <summary className="flex cursor-pointer list-none items-center gap-1 text-sm text-muted-foreground">
          <ChevronDown className="size-4 -rotate-90 group-open:rotate-0" />
          {t('desktopAccess.other', 'Other connection options')}
        </summary>
        <div className="mt-3 space-y-3">
          <p className="text-sm text-muted-foreground">
            {t(
              'auto.components.settings.serverList.shareDialogDescriptionRuns',
              'Anyone with the link can run commands as you on this computer until you revoke it.'
            )}
          </p>
          {children}
        </div>
      </details>
    </>
  )
}
