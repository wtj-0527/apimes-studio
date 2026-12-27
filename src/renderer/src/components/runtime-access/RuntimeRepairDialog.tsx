import { Loader2, Link2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { parseHostAccessLink } from '../../../../shared/remote-runtime/pairing/remote-pairing-address'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { translateHostAccessLinkError } from '@/lib/remote-pairing/remote-pairing-copy'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { DesktopJoin } from '../../../../shared/apimes/desktop-join'
import { computerPairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import {
  desktopRequest,
  useDesktopAccess
} from '@/components/settings/runtime-environments/desktop-access'
import { useDesktopFailure } from '@/components/settings/runtime-environments/desktop-failure'
import { RenewStudio } from '@/components/settings/runtime-environments/desktop-renew'
import { connectSavedComputer, refreshPairedComputer } from './connect-saved-computer'
import { PairingInput } from './PairingInput'
import {
  RuntimeHostAccessFailureAlert,
  type RuntimeHostAccessFailure
} from './RuntimeHostAccessFailureAlert'

type RuntimeRepairDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  environmentId: string
  name: string
  onCloseAutoFocus?: (event: Event) => void
  onRepaired?: () => void
}

export function RuntimeRepairDialog({
  open,
  onOpenChange,
  environmentId,
  name,
  onCloseAutoFocus,
  onRepaired
}: RuntimeRepairDialogProps): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md" onCloseAutoFocus={onCloseAutoFocus}>
        {/* Unmount form content on close so reopening starts with an empty link. */}
        <RuntimeRepairForm
          environmentId={environmentId}
          name={name}
          busy={busy}
          setBusy={setBusy}
          onRepaired={onRepaired}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function RuntimeRepairForm({
  environmentId,
  name,
  busy,
  setBusy,
  onRepaired,
  onClose
}: {
  environmentId: string
  name: string
  busy: boolean
  setBusy: (busy: boolean) => void
  onRepaired?: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [accessLink, setAccessLink] = useState('')
  const [failure, setFailure] = useState<RuntimeHostAccessFailure | null>(null)
  const mountedRef = useMountedRef()
  const parsed = useMemo(() => parseHostAccessLink(accessLink), [accessLink])
  const [attempted, setAttempted] = useState(false)
  const { enabled: acceptsCodes } = useDesktopAccess()
  const code = useMemo(
    () => (acceptsCodes ? computerPairingCode(accessLink) : null),
    [acceptsCodes, accessLink]
  )
  const [join] = useState(() => new DesktopJoin(environmentId))
  const [joinError, setJoinError] = useState<string>()
  const joinFailure = useDesktopFailure(joinError)
  const inputError = (attempted || accessLink.trim() !== '') && !parsed.ok && !code
  useEffect(() => () => join.cancel(), [join])

  const succeed = (): void => {
    onRepaired?.()
    toast.success(
      t('auto.components.settings.RuntimeRepairDialog.success', 'Re-paired with {{name}}', {
        name
      })
    )
    if (mountedRef.current) {
      onClose()
    }
  }

  const submitCode = (value: string): void => {
    setBusy(true)
    setJoinError(undefined)
    void join.submit(value, desktopRequest, connectSavedComputer, (reason) => {
      setBusy(false)
      if (reason) {
        setJoinError(reason)
      } else {
        succeed()
      }
    })
  }

  const submit = async (): Promise<void> => {
    if (busy) {
      return
    }
    if (code) {
      submitCode(code)
      return
    }
    if (!parsed.ok) {
      return
    }
    setBusy(true)
    setFailure(null)
    try {
      const result = await window.api.runtimeEnvironments.repairFromPairingCode({
        selector: environmentId,
        pairingCode: accessLink.trim()
      })
      if (!result.ok) {
        if (mountedRef.current) {
          setFailure(result)
        }
        return
      }
      await refreshPairedComputer(environmentId)
      succeed()
    } catch (error) {
      toast.error(
        readIpcErrorDetail(error) ??
          t('auto.components.settings.RuntimeRepairDialog.failed', 'Re-pair failed')
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        setAttempted(true)
        void submit()
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {t('auto.components.settings.RuntimeRepairDialog.title', 'Re-pair {{name}}', {
            name
          })}
        </DialogTitle>
        <DialogDescription>
          {t(
            'desktopAccess.repairHint',
            '{{name}} no longer accepts this computer. On {{name}}, open Settings → Remote Hosts, choose Share, copy the pairing code and paste it here. Both computers must be signed in to the same account.',
            { name }
          )}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        <Label htmlFor="runtime-repair-access-link">
          {t('desktopAccess.codeOrLink', 'Pairing code or access link')}
        </Label>
        <PairingInput
          id="runtime-repair-access-link"
          autoFocus
          value={accessLink}
          disabled={busy}
          aria-invalid={inputError || failure !== null || Boolean(joinFailure)}
          aria-describedby={
            failure
              ? 'runtime-repair-error'
              : inputError || joinFailure
                ? 'runtime-repair-access-link-error'
                : 'runtime-repair-access-link-help'
          }
          onValueChange={(value) => {
            join.cancel()
            setJoinError(undefined)
            setFailure(null)
            setAccessLink(value)
          }}
          placeholder={t('desktopAccess.paste', 'Paste a pairing code or access link')}
          className="min-w-0 font-mono"
        />
        {inputError && !parsed.ok ? (
          <p id="runtime-repair-access-link-error" className="text-xs text-destructive">
            {translateHostAccessLinkError(parsed.kind, t)}
          </p>
        ) : joinError === 'studio_plan_required' ? (
          <RenewStudio />
        ) : joinFailure ? (
          <p
            id="runtime-repair-access-link-error"
            role="alert"
            className="text-xs text-destructive"
          >
            {joinFailure}
          </p>
        ) : null}
        <p id="runtime-repair-access-link-help" className="text-xs text-muted-foreground">
          {t(
            'auto.components.settings.RuntimeRepairDialog.accessLinkHelp',
            'On a server with no screen, run `orca pair` there to get a link.'
          )}
        </p>
      </div>
      {failure ? (
        <RuntimeHostAccessFailureAlert
          id="runtime-repair-error"
          failure={failure}
          endpoint={parsed.ok ? parsed.value.displayEndpoint : null}
        />
      ) : null}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={busy && !code}
          onClick={() => {
            join.cancel()
            setBusy(false)
            onClose()
          }}
        >
          {t('auto.components.settings.RuntimeHostAccessForm.cancel', 'Cancel')}
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Link2 />}
          {t('auto.components.settings.RuntimeRepairDialog.submit', 'Re-pair')}
        </Button>
      </DialogFooter>
    </form>
  )
}
