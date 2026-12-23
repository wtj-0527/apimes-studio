import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { APIMES_STUDIO_PLAN_URL } from '../../../../../shared/apimes/apimes/apimes-agent-routing'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
export function RenewStudio() {
  const t = useTranslate()
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span>{t('desktopAccess.subscription', 'An active Studio subscription is required.')}</span>
      <Button size="sm" onClick={() => openAppHttpLink(APIMES_STUDIO_PLAN_URL)}>
        {t('desktopAccess.renew', 'Renew Studio')}
      </Button>
    </div>
  )
}
