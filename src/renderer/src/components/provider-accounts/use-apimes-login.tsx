import { useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../ui/button'
import { LoadingSpinner } from '../ui/LoadingSpinner'
import type { ApimesDeviceCode } from '../../../../shared/apimes/apimes/apimes-agent-routing'
import { runDeviceLogin, openApimesSignInPage } from './apimes-device-login'

export function useApimesLogin(onSuccess: () => void) {
  const t = useTranslate()
  const controller = useRef<AbortController | null>(null)
  const [code, setCode] = useState<ApimesDeviceCode | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => () => controller.current?.abort(), [])
  function cancel(): void {
    controller.current?.abort()
    controller.current = null
    setCode(null)
    setBusy(false)
    setFailed(false)
  }
  function start(): void {
    if (controller.current) {
      return
    }
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    setFailed(false)
    void runDeviceLogin(abort.signal, t, setCode).then(
      (status) => {
        if (!abort.signal.aborted && status?.connected) {
          cancel()
          onSuccess()
        } else if (!abort.signal.aborted) {
          cancel()
          setFailed(true)
        }
      },
      () => {
        if (!abort.signal.aborted) {
          cancel()
          setFailed(true)
        }
      }
    )
  }
  const feedback = code ? (
    <div className="space-y-3 text-sm">
      <p>
        {t(
          'apimes.apimes.confirmCode',
          'Confirm this code on the APIMes page. Waiting for approval…'
        )}
      </p>
      <div className="font-mono text-lg tracking-widest">{code.userCode}</div>
      <Button
        variant="outline"
        size="sm"
        onClick={() => openApimesSignInPage(code.verificationUriComplete)}
      >
        {t('apimes.apimes.openPage', 'Open the page again')}
      </Button>
      <Button variant="ghost" size="sm" onClick={cancel}>
        {t('apimes.apimes.cancel', 'Cancel')}
      </Button>
    </div>
  ) : busy ? (
    <LoadingSpinner />
  ) : failed ? (
    <p role="alert">{t('apimes.apimes.loginFailed', 'Could not sign in. Try again.')}</p>
  ) : null
  return { start, cancel, busy, feedback }
}
