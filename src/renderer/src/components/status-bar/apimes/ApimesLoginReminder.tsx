import { LogIn, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Popover, PopoverTrigger, PopoverContent } from '../../ui/popover'
import { useApimesLogin } from '../../provider-accounts/use-apimes-login'
import {
  snoozeLoginReminder,
  useLoginReminderHidden
} from '../../provider-accounts/apimes-reminder'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'

export function ApimesLoginReminder({
  refresh,
  chipClass
}: {
  refresh: () => void
  chipClass: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const login = useApimesLogin(refresh)
  const hidden = useLoginReminderHidden()
  if (hidden || isWebClientLocation() || !isApimesForkActive()) {
    return null
  }
  const dismiss = t('apimes.apimes.hideLogin', 'Hide sign-in reminder for 30 days')
  return (
    <div className="flex min-w-0 items-center">
      <Popover
        open={Boolean(login.feedback)}
        onOpenChange={(open) => (open ? login.start() : login.cancel())}
      >
        <PopoverTrigger asChild>
          <button
            title={t('apimes.apimes.statusBar.signInHint', 'Sign in to see your usage here.')}
            className={chipClass}
            type="button"
          >
            <LogIn className="size-3.5 shrink-0" />
            <span className="truncate">
              {t('apimes.apimes.statusBar.signIn', 'Sign in to APIMes')}
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" className="w-80">
          {login.feedback}
        </PopoverContent>
      </Popover>
      <button
        className={chipClass}
        type="button"
        onClick={snoozeLoginReminder}
        title={dismiss}
        aria-label={dismiss}
      >
        <X className="size-3" />
      </button>
    </div>
  )
}
