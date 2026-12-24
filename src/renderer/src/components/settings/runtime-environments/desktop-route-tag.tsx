import { useTranslate } from '@/i18n/use-translate'
import { ServerRowTag } from '../host-rows/ServerListRow'
import { useRuntimeServersPage } from './runtime-servers-page-context'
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
export function DesktopRouteTag({ environmentId }: { environmentId: string }) {
  const { desktop } = useRuntimeServersPage()
  const route = desktop.devices?.find((d) => d.environmentId === environmentId)?.route
  return route ? (
    <ServerRowTag>
      <DesktopRouteLabel route={route} />
    </ServerRowTag>
  ) : null
}
