import { useEffect, useState, useRef } from 'react'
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
  connect: (id: string) => Promise<boolean>
  close: () => void
}) {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [savedId, setSavedId] = useState<string>()
  const access = useDesktopAccess()
  const saved = savedId ? access.devices?.find((d) => d.environmentId === savedId) : undefined
  const failure = useDesktopFailure(saved?.error ?? error)
  useEffect(() => {
    if (saved?.route && !busy) {
      close()
    }
  }, [saved?.route, busy, close])
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  async function claim() {
    let r = await desktopRequest({ action: 'claim', code: value.trim() })
    while (!r.error && r.state === 'pending' && r.claim) {
      const id = r.claim.id
      await new Promise((resolve) => setTimeout(resolve, 1500))
      if (!active.current) {
        void desktopRequest({ action: 'revoke', id })
        return
      }
      r = await desktopRequest({ action: 'status', id })
    }
    if (!active.current) {
      return
    }
    if (!r.environmentId) {
      setError(r.error ?? r.state ?? 'network')
      return
    }
    setSavedId(r.environmentId)
    return r.environmentId
  }
  async function submit() {
    if (!value.trim() || busy) {
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      const id = savedId ?? (await claim())
      if (!id) {
        return
      }
      if (await connect(id)) {
        if (active.current) {
          close()
        }
      } else {
        setError('peer_offline')
      }
    } catch {
      setError('network')
    }
  }
  const placeholder = t('desktopAccess.paste', 'Paste a pairing code or access link')
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        void submit().finally(() => setBusy(false))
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
          disabled={busy}
          onChange={(e) => {
            setSavedId(undefined)
            setError(undefined)
            onChange(normalizeDesktopPairingInput(e.target.value))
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
