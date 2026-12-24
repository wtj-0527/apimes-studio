import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../ui/button'
import { snoozeLoginReminder, loginReminderHidden } from '../provider-accounts/apimes-reminder'
import { useApimesLogin } from '../provider-accounts/use-apimes-login'
import logo from '../../../../../resources/logo.svg'
import { OnboardingLanguageLoading } from './OnboardingLanguageLoading'
import { OnboardingLanguageSwitcher } from './OnboardingLanguageSwitcher'
import { useOnboardingLanguageOffer } from './use-onboarding-language-offer'

export function ApimesLoginStep({ onContinue }: { onContinue: () => void }): React.JSX.Element {
  const t = useTranslate()
  const login = useApimesLogin(onContinue)
  const [ready, setReady] = useState(false)
  const [open, setOpen] = useState(false)
  const offer = useOnboardingLanguageOffer(-1)
  useEffect(() => {
    let live = true
    if (loginReminderHidden()) {
      onContinue()
      return
    }
    void window.api.apimes.getStatus().then(
      (status) => {
        if (live) {
          if (status.connected) {
            onContinue()
          } else {
            setReady(true)
          }
        }
      },
      () => {
        if (live) {
          onContinue()
        }
      }
    )
    return () => {
      live = false
    }
  }, [onContinue])
  function skip(): void {
    snoozeLoginReminder()
    onContinue()
  }
  if (!ready) {
    return <OnboardingLanguageLoading />
  }
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 text-foreground"
      data-onboarding-overlay
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !open) {
          if (login.feedback) {
            login.cancel()
          } else {
            skip()
          }
        }
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="apimes-login-title"
        className="flex max-h-full w-full max-w-xl flex-col scrollbar-sleek overflow-auto rounded-xl border border-border bg-card p-6 text-card-foreground shadow-lg"
      >
        <div className="flex items-center justify-between">
          <img src={logo} alt="" className="h-7 invert dark:invert-0" />
          <OnboardingLanguageSwitcher offer={offer} open={open} onOpenChange={setOpen} />
        </div>
        <h1 id="apimes-login-title" className="mt-8 text-2xl font-semibold tracking-tight">
          {t('apimes.apimes.loginTitle', 'Sign in to your APIMes account')}
        </h1>
        {login.feedback ? (
          <div className="mt-4">{login.feedback}</div>
        ) : (
          <p className="my-4 text-sm leading-relaxed text-muted-foreground">
            {t(
              'apimes.apimes.signInHint',
              'Sign in opens the APIMes page in your browser. Confirm the code shown here and you are connected automatically.'
            )}
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={skip}>
            {t('apimes.apimes.skipLogin', 'Skip for now')}
          </Button>
          {!login.feedback ? (
            <Button onClick={login.start}>
              {t('apimes.apimes.chatSignIn', 'Sign in to APIMes')}
            </Button>
          ) : null}
        </div>
      </section>
    </div>
  )
}
