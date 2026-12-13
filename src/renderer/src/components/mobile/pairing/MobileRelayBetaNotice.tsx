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
  if (isApimesForkActive()) {
    return null
  }
  return (
    <p className={cn('text-[11px] text-muted-foreground', className)}>
      {t('auto.components.settings.MobileRelayBetaNotice.notice', 'Orca Relay is in beta.')}
    </p>
  )
}
