import { KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import type { BrowserPasskeyHandoffImport } from '../../../../../../shared/browser/prompts/browser-passkey-handoff'
import { BrowserBrandIcon } from '../../import/BrowserBrandIcon'
import { BrowserPasskeyBannerFrame } from './BrowserPasskeyBannerFrame'
import { shortBrowserLabel } from './BrowserSignInImportBanner'
import type { BrowserPasskeyHandoffPhase } from './browser-passkey-handoff-state'

function useHandoffCopy(
  signInImport: BrowserPasskeyHandoffImport,
  phase: BrowserPasskeyHandoffPhase
): { title: string; detail: string } {
  const t = useTranslate()
  const { site } = signInImport
  const browser = signInImport.browserLabel
    ? shortBrowserLabel(signInImport.browserLabel)
    : t('browser.passkey.handoff.defaultBrowser', 'your default browser')
  const values = { site, browser }
  if (signInImport.browserLabel && !signInImport.browserFamily) {
    return {
      title: t(
        'browser.passkey.handoff.unsupportedTitle',
        'Logins can’t be imported from {{browser}}',
        values
      ),
      detail: t(
        'browser.passkey.handoff.unsupportedDetail',
        'Signing in there won’t sign you in here. Cancel the passkey and choose another way to verify on this page.'
      )
    }
  }
  switch (phase.kind) {
    case 'waiting':
    case 'importing':
      return {
        title: t(
          'browser.passkey.handoff.waitingTitle',
          'After signing in to {{site}} in {{browser}}, come back here to import the login',
          values
        ),
        detail: t(
          'browser.passkey.handoff.waitingDetail',
          'The two browsers don’t share logins. Only {{site}} is imported.',
          values
        )
      }
    case 'no-login':
      return {
        title: t(
          'browser.passkey.handoff.noLoginTitle',
          'No {{site}} login found in {{browser}}',
          values
        ),
        detail: t(
          'browser.passkey.handoff.noLoginDetail',
          'Finish signing in there, wait about 30 seconds for the browser to save it, then try again.'
        )
      }
    case 'no-new-login':
      return {
        title: t(
          'browser.passkey.handoff.noNewLoginTitle',
          'No new {{site}} login in {{browser}} yet',
          values
        ),
        detail: t(
          'browser.passkey.handoff.noNewLoginDetail',
          'If you just signed in, wait about 30 seconds and try again. If you were already signed in there, import what it has.'
        )
      }
    case 'failed':
      return {
        title: t('browser.signInImport.importFailed', 'Could not import login from {{browser}}.', {
          browser
        }),
        detail: phase.reason
      }
    case 'refused':
      return {
        title: t(
          'browser.passkey.handoff.refusedTitle',
          '{{site}} still asks you to sign in',
          values
        ),
        detail: t(
          'browser.passkey.handoff.refusedDetail',
          'The sign-in in {{browser}} may not be finished, or {{site}} doesn’t accept imported logins. Import again, or sign in on this page another way.',
          values
        )
      }
  }
}

/** What to do after a passkey sign-in moved to the system browser. */
export function BrowserPasskeyHandoffBanner({
  signInImport,
  phase,
  passkeyPending,
  onImport,
  onCancelPasskey,
  onDismiss
}: {
  signInImport: BrowserPasskeyHandoffImport
  phase: BrowserPasskeyHandoffPhase
  passkeyPending: boolean
  /** `evenIfOlder` imports a login the browser had before the link opened. */
  onImport: (evenIfOlder: boolean) => void
  onCancelPasskey: () => void
  onDismiss: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { title, detail } = useHandoffCopy(signInImport, phase)
  const canImport = !signInImport.browserLabel || signInImport.browserFamily !== null
  const importing = phase.kind === 'importing'
  return (
    <BrowserPasskeyBannerFrame
      icon={
        signInImport.browserFamily ? (
          <BrowserBrandIcon family={signInImport.browserFamily} />
        ) : (
          <KeyRound className="size-4 text-status-warning" aria-hidden />
        )
      }
      title={title}
      detail={detail}
      failed={phase.kind === 'failed'}
      wide
      dismissDisabled={importing}
      onDismiss={onDismiss}
    >
      {passkeyPending ? (
        <Button
          type="button"
          size="xs-notice"
          variant="outline"
          className="shrink-0"
          disabled={importing}
          onClick={onCancelPasskey}
        >
          {t('browser.passkey.notice.cancel', 'Cancel passkey')}
        </Button>
      ) : null}
      {canImport && phase.kind === 'no-new-login' ? (
        <Button
          type="button"
          size="xs-notice"
          variant="outline"
          className="shrink-0"
          onClick={() => onImport(true)}
        >
          {t('browser.passkey.handoff.importAnyway', 'Import anyway')}
        </Button>
      ) : null}
      {canImport ? (
        <Button
          type="button"
          size="xs-notice"
          variant="default"
          className="shrink-0"
          disabled={importing}
          onClick={() => onImport(phase.kind === 'refused')}
        >
          {importing ? (
            <>
              <LoadingSpinner className="size-3" />
              {t('browser.signInImport.importing', 'Importing…')}
            </>
          ) : phase.kind === 'waiting' ? (
            t('browser.passkey.handoff.importAction', 'Import login')
          ) : (
            t('browser.signInImport.retry', 'Retry')
          )}
        </Button>
      ) : null}
    </BrowserPasskeyBannerFrame>
  )
}
