import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useNow } from '@/lib/window-activity/use-now'

import { Button } from '../../ui/button'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { APIMES_STUDIO_PLAN_URL } from '../../../../../shared/apimes/apimes/apimes-agent-routing'
import { TRIAL_WARNING_MS } from '../../../../../shared/bots/connector-access'
import { connectorPlanDate } from '../../bots/connector-plan/connector-plan-copy'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'

// Retain the beta qualifier wherever public builds offer Relay.
// APIMes fork layer: the APIMes relay is APIMes Studio's production service, not a beta.
export function MobileRelayBetaNotice({
  className
}: {
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const caps = useAppStoreKey('orcaProfileAuthStatus', (auth) => auth?.capabilities)
  const now = useNow(60000, !!caps?.studioPlan?.trial)
  if (isApimesForkActive()) {
    const plan = caps?.studioPlan
    if (!plan?.trial || !plan.expiresAt || !caps?.flags['relay.use']) {
      return null
    }
    const date = connectorPlanDate(plan.expiresAt)
    const soon = plan.expiresAt - now <= TRIAL_WARNING_MS
    return (
      <div
        className={cn(
          'text-xs',
          soon ? 'text-status-warning-text' : 'text-muted-foreground',
          className
        )}
      >
        {soon
          ? t('apimes.connectorPlan.trialEnding', 'Your free trial ends on {{date}}.', { date })
          : t('apimes.connectorPlan.trialUntil', 'Studio free trial, ends {{date}}.', { date })}
        {soon ? (
          <Button variant="link" size="sm" onClick={() => openAppHttpLink(APIMES_STUDIO_PLAN_URL)}>
            {t('apimes.connectorPlan.subscribe', 'Subscribe')}
          </Button>
        ) : null}
      </div>
    )
  }
  return (
    <p className={cn('text-[11px] text-muted-foreground', className)}>
      {t('auto.components.settings.MobileRelayBetaNotice.notice', 'Orca Relay is in beta.')}
    </p>
  )
}
