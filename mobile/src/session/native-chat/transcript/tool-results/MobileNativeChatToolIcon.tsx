import {
  Bot,
  Brain,
  Eye,
  Folder,
  Globe,
  ListChecks,
  MessageSquareMore,
  Pencil,
  Plug,
  Search,
  SquareTerminal,
  Wrench,
  type AppIcon
} from '../../../../components/icons/app-icons'
import { ApimesTerminalToolDot, useApimesTerminalLook } from '../../apimes-terminal-look'
import type { NativeChatToolIconName } from '../../../../../../src/shared/native-chat/tools/native-chat-tool-icon'

const GLYPHS: Record<NativeChatToolIconName, AppIcon> = {
  eye: Eye,
  search: Search,
  folder: Folder,
  'square-terminal': SquareTerminal,
  pencil: Pencil,
  globe: Globe,
  plug: Plug,
  bot: Bot,
  'list-checks': ListChecks,
  wrench: Wrench,
  'message-square-more': MessageSquareMore,
  brain: Brain
}

export function MobileNativeChatToolGlyph({
  name,
  size,
  color
}: {
  name: NativeChatToolIconName
  size: number
  color: string
}): React.JSX.Element {
  const Glyph = GLYPHS[name]
  const terminal = useApimesTerminalLook()
  if (terminal) {
    return <ApimesTerminalToolDot size={size} color={color} />
  }
  return <Glyph size={size} color={color} strokeWidth={2} />
}
