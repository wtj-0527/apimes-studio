import { useTranslate } from '@/i18n/use-translate'
import { ServerRowTag } from '../host-rows/ServerListRow'
import { useRuntimeServersPage } from './runtime-servers-page-context'
import type { DesktopRoute } from '../../../../../shared/apimes/desktop-remote'
export function DesktopRouteLabel({ route }: { route: DesktopRoute }) {
  const t = useTranslate()
  if (route === 'direct') {
    return <>{t('desktopAccess.direct', 'Direct')}</>
  }
  if (route === 'peer') {
    return <>{t('desktopAccess.peer', 'P2P')}</>
  }
  return (
    <>
      {t('desktopAccess.relay', 'APIMes relay')} ·{' '}
      {t('desktopAccess.quality', 'Using relay. Image quality may drop.')}
    </>
  )
}
export function DesktopRouteTag({ environmentId }: { environmentId: string }) {
  const { desktop } = useRuntimeServersPage()
  const route = desktop.devices?.find((d) => d.environmentId === environmentId)?.route
  return route ? (
    <ServerRowTag>
      <DesktopRouteLabel route={route} />
    </ServerRowTag>
  ) : null
}
