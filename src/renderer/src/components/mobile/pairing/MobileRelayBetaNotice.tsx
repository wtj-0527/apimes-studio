import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { isMesForkActive } from '../../../../../shared/branding/mes-fork-mode'

// Retain the beta qualifier wherever public builds offer Relay.
// Mes fork layer: the APIMes relay is APIMes Studio's production service, not a beta.
export function MobileRelayBetaNotice({
  className
}: {
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  if (isMesForkActive()) {
    return null
  }
  return (
    <p className={cn('text-[11px] text-muted-foreground', className)}>
      {t('auto.components.settings.MobileRelayBetaNotice.notice', 'Orca Relay is in beta.')}
    </p>
  )
}
