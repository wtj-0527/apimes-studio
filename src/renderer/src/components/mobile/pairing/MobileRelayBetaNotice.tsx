import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useStudioPlan } from '@/lib/use-studio-plan'
import { showRelayPlan } from '@/lib/studio-plan-status'
import { useStudioPlanRecheck } from '../use-studio-plan-recheck'

import { Button } from '../../ui/button'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { APIMES_STUDIO_PLAN_URL } from '../../../../../shared/apimes/apimes/apimes-agent-routing'
import { connectorPlanDate } from '../../bots/connector-plan/connector-plan-copy'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'

// Retain the beta qualifier wherever public builds offer Relay.
// APIMes fork layer: the APIMes relay is APIMes Studio's production service, not a beta.
export function MobileRelayBetaNotice({
  planRequired = false,
  className
}: {
  planRequired?: boolean
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const plan = useStudioPlan()
  const relayEnabled = useAppStoreKey(
    'orcaProfileAuthStatus',
    (auth) => !!auth?.capabilities?.flags['relay.use']
  )
  // Refresh publishes changed capabilities to the store without a pairing retry.
  useStudioPlanRecheck(!!plan?.warn && !plan.trial && !planRequired, () => {})
  if (isApimesForkActive()) {
    if (!plan || !showRelayPlan(plan.trial, relayEnabled, planRequired)) {
      return null
    }
    return <StudioPlanNotice plan={plan} className={className} />
  }
  return (
    <p className={cn('text-[11px] text-muted-foreground', className)}>
      {t('auto.components.settings.MobileRelayBetaNotice.notice', 'Orca Relay is in beta.')}
    </p>
  )
}

export function StudioPlanNotice({
  plan,
  className,
  expiredMessage
}: {
  plan: NonNullable<ReturnType<typeof useStudioPlan>>
  className?: string
  expiredMessage?: string
}) {
  const t = useTranslate()
  const date = connectorPlanDate(plan.expiresAt)
  const message =
    plan.trial && plan.expired
      ? t('apimes.connectorPlan.trialEnded', 'Your free trial has ended.')
      : plan.trial
        ? plan.warn
          ? t('apimes.connectorPlan.trialEnding', 'Your free trial ends on {{date}}.', { date })
          : t('apimes.connectorPlan.trialUntil', 'Studio free trial, ends {{date}}.', { date })
        : plan.expired
          ? t('apimes.studioPlan.expired', 'Your Studio subscription expired on {{date}}.', {
              date
            })
          : plan.warn
            ? t('apimes.studioPlan.ending', 'Your Studio subscription expires on {{date}}.', {
                date
              })
            : t('apimes.studioPlan.active', 'Your Studio subscription is valid until {{date}}.', {
                date
              })
  const notice = plan.expired && expiredMessage ? `${message} ${expiredMessage}` : message
  const linkStart = plan.warn ? notice.lastIndexOf(' ') + 1 : notice.length
  return (
    <div
      className={cn(
        'text-xs',
        plan.warn ? 'text-status-warning-text' : 'text-muted-foreground',
        className
      )}
    >
      {notice.slice(0, linkStart)}
      {plan.warn ? (
        <span className="whitespace-nowrap">
          {notice.slice(linkStart)}{' '}
          <Button
            variant="link"
            size="inline"
            className="inline h-auto align-baseline text-xs"
            onClick={() => openAppHttpLink(APIMES_STUDIO_PLAN_URL)}
          >
            {plan.trial
              ? t('apimes.connectorPlan.subscribe', 'Subscribe')
              : t('apimes.connectorPlan.renew', 'Renew')}
          </Button>
        </span>
      ) : null}
    </div>
  )
}
