import { useEffect, useState } from 'react'
import { DesktopJoin } from '../../../../../shared/apimes/desktop-join'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DialogFooter } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { desktopRequest, normalizeDesktopPairingInput, useDesktopAccess } from './desktop-access'
import { useDesktopFailure } from './desktop-failure'
import { RenewStudio } from './desktop-renew'

export function DesktopConnect({
  value,
  onChange,
  connect,
  close
}: {
  value: string
  onChange: (s: string) => void
  connect: (id: string, signal: AbortSignal) => Promise<boolean>
  close: () => void
}) {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [join] = useState(() => new DesktopJoin())
  const { account } = useDesktopAccess()
  const failure = useDesktopFailure(error)
  useEffect(() => {
    setBusy(false)
    setError(undefined)
    return () => join.cancel()
  }, [join, value, account])
  function cancel() {
    join.cancel()
    close()
  }
  const placeholder = t('desktopAccess.paste', 'Paste a pairing code or access link')
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (!value.trim() || busy) {
          return
        }
        setBusy(true)
        setError(undefined)
        void join.submit(value.trim(), desktopRequest, connect, (reason) => {
          setBusy(false)
          if (reason) {
            setError(reason)
          } else {
            close()
          }
        })
      }}
    >
      <div className="space-y-2">
        <Input
          variant="code"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          aria-label={placeholder}
          value={value}
          onChange={(e) => {
            const next = normalizeDesktopPairingInput(e.target.value)
            if (next !== value) {
              join.cancel()
              setError(undefined)
              onChange(next)
            }
          }}
        />
        {error === 'studio_plan_required' ? (
          <RenewStudio />
        ) : failure ? (
          <p role="alert" className="text-xs text-destructive">
            {failure}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        {busy && (
          <Button type="button" variant="outline" onClick={cancel}>
            {t('desktopAccess.cancel', 'Cancel')}
          </Button>
        )}
        <Button type="submit" disabled={busy || !value.trim() || error === 'studio_plan_required'}>
          {busy ? (
            <>
              <Loader2 className="animate-spin" />
              {t('desktopAccess.connecting', 'Connecting…')}
            </>
          ) : (
            t('desktopAccess.connect', 'Connect')
          )}
        </Button>
      </DialogFooter>
    </form>
  )
}
