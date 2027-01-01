import { ArrowLeftRight, Cloud, RotateCw, Wifi, WifiOff } from 'lucide-react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { DesktopRoute, DesktopView } from '../../../../../shared/apimes/desktop-remote'
export type Device = NonNullable<DesktopView['devices']>[number]
export type NetworkStatus = DesktopRoute | 'connecting' | 'offline'
export function statusOf(d: Device): NetworkStatus {
  if (d.connecting) {
    return 'connecting'
  }
  return (d.environmentId || d.online) && d.route ? d.route : 'offline'
}
const icons = {
  direct: Wifi,
  peer: ArrowLeftRight,
  relay: Cloud,
  connecting: RotateCw,
  offline: WifiOff
}
export function routeName(route: NetworkStatus, t: Translate) {
  switch (route) {
    case 'peer':
      return t('computers.peer', 'P2P direct')
    case 'direct':
      return t('desktopAccess.direct', 'LAN direct')
    case 'relay':
      return t('desktopAccess.relay', 'Premium Relay')
    case 'connecting':
      return t('desktopAccess.connecting', 'Connecting…')
    case 'offline':
      return t('computers.offline', 'Offline')
  }
}
export function RouteIcon({ route }: { route: NetworkStatus }) {
  const Icon = icons[route]
  return (
    <Icon
      aria-hidden
      className={
        route === 'connecting'
          ? 'size-3.5 shrink-0 text-status-warning-text'
          : route === 'offline'
            ? 'size-3.5 shrink-0 text-destructive'
            : 'size-3.5 shrink-0 text-muted-foreground'
      }
    />
  )
}
export function DesktopRouteLabel({
  route,
  icon = false,
  onLabelClick
}: {
  route: NetworkStatus
  icon?: boolean
  onLabelClick?: () => void
}) {
  const t = useTranslate()
  const name = routeName(route, t)
  return icon ? (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      <RouteIcon route={route} />
      {onLabelClick ? <span onClick={onLabelClick}>{name}</span> : name}
    </span>
  ) : (
    <>{name}</>
  )
}
