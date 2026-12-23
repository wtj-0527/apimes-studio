import { useDesktopAccess } from '../../settings/runtime-environments/desktop-access'
import { useTranslate } from '@/i18n/use-translate'
export function DesktopRelayNotice({ id }: { id: string }) {
  const access = useDesktopAccess()
  const t = useTranslate()
  if (!access.devices?.some((d) => d.environmentId === id && d.route === 'relay')) {
    return null
  }
  return (
    <div
      role="status"
      className="shrink-0 border-b border-border bg-muted/30 px-3 py-1 text-xs text-muted-foreground"
    >
      {t('desktopAccess.quality', 'Using relay. Image quality may drop.')}
    </div>
  )
}
