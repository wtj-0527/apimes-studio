// Bottom tab bar glyphs: the app's Hugeicons, drawn heavier when the tab is active.
import {
  Activity,
  Bell,
  Bot,
  Files,
  Folder,
  Gauge,
  ListTodo,
  MessageCircle,
  Monitor,
  Zap,
  type AppIcon
} from '../../components/icons/app-icons'
import type { HomeBarItemId } from './home-tabs'

export { Bot as HomeBotIcon } from '../../components/icons/app-icons'

export type HomeTabIconProps = { size: number; color: string; active: boolean }

// The free set has no solid faces, so the active tab reads by weight as well as colour.
const IDLE_STROKE = 2
const ACTIVE_STROKE = 2.6

function tabIcon(Icon: AppIcon) {
  function HomeTabIcon({ size, color, active }: HomeTabIconProps) {
    return <Icon size={size} color={color} strokeWidth={active ? ACTIVE_STROKE : IDLE_STROKE} />
  }
  return HomeTabIcon
}

export const HOME_TAB_ICONS: Record<HomeBarItemId, (props: HomeTabIconProps) => React.JSX.Element> =
  {
    feed: tabIcon(Activity),
    bots: tabIcon(Bot),
    agents: tabIcon(MessageCircle),
    automations: tabIcon(Zap),
    computers: tabIcon(Monitor),
    workspaces: tabIcon(Folder),
    activity: tabIcon(Bell),
    usage: tabIcon(Gauge),
    tasks: tabIcon(ListTodo),
    artifacts: tabIcon(Files)
  }
