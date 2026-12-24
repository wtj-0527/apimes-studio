import { useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../ui/button'
import { LoadingSpinner } from '../ui/LoadingSpinner'
import type {
  ApimesDeviceCode,
  ApimesStatus
} from '../../../../shared/apimes/apimes/apimes-agent-routing'
import { runDeviceLogin, openApimesSignInPage } from './apimes-device-login'

export function useApimesLogin(
  onSuccess: (status: ApimesStatus) => void,
  describeError?: (error: unknown) => string
) {
  const t = useTranslate()
  const controller = useRef<AbortController | null>(null)
  const [code, setCode] = useState<ApimesDeviceCode | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  function cancel(): void {
    controller.current?.abort()
    controller.current = null
    setCode(null)
    setBusy(false)
    setFailure(null)
  }
  function start(): void {
    if (controller.current) {
      return
    }
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    setFailure(null)
    void runDeviceLogin(abort.signal, t, setCode).then(
      (status) => {
        if (!abort.signal.aborted && status?.connected) {
          cancel()
          onSuccess(status)
        } else if (!abort.signal.aborted) {
          cancel()
          setFailure(t('apimes.apimes.loginFailed', 'Could not sign in. Try again.'))
        }
      },
      (error: unknown) => {
        if (!abort.signal.aborted) {
          cancel()
          setFailure(
            describeError?.(error) ||
              t('apimes.apimes.loginFailed', 'Could not sign in. Try again.')
          )
        }
      }
    )
  }
  const feedback =
    busy || failure ? (
      <ApimesLoginFeedback code={code} failure={failure} cancel={cancel} retry={start} />
    ) : null
  return { start, cancel, busy, feedback }
}

function ApimesLoginFeedback({
  code,
  failure,
  cancel,
  retry
}: {
  code: ApimesDeviceCode | null
  failure: string | null
  cancel: () => void
  retry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (failure) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-xs wrap-anywhere text-destructive">
          {failure}
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={cancel}>
            {t('apimes.apimes.cancel', 'Cancel')}
          </Button>
          <Button size="sm" onClick={retry}>
            {t('common.retry', 'Retry')}
          </Button>
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {t('apimes.apimes.confirmCode', 'Check and confirm the code in your browser.')}
      </p>
      <div className="rounded-md bg-muted py-2 text-center font-mono text-lg font-bold tracking-widest select-text">
        {code?.userCode ?? '••••-••••'}
      </div>
      <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
        <LoadingSpinner className="size-3.5" />
        {code
          ? t('apimes.apimes.waitingForConfirmation', 'Waiting for confirmation…')
          : t('apimes.apimes.loading', 'Loading…')}
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={cancel}>
          {t('apimes.apimes.cancel', 'Cancel')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={!code}
          onClick={() => code && openApimesSignInPage(code.verificationUriComplete)}
        >
          {t('apimes.apimes.openPage', 'Open the page again')}
        </Button>
      </div>
    </div>
  )
}
