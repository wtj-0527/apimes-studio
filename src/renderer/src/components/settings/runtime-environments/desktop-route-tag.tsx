import { useTranslate } from '@/i18n/use-translate'
import type { DesktopRoute } from '../../../../../shared/apimes/desktop-remote'
export function DesktopRouteLabel({ route }: { route: DesktopRoute }) {
  const t = useTranslate()
  if (route === 'peer') {
    return <>{t('computers.peer', 'P2P')}</>
  }
  if (route !== 'relay') {
    return <>{t('desktopAccess.direct', 'Direct')}</>
  }
  return <>{t('desktopAccess.relay', 'Relay')}</>
}
