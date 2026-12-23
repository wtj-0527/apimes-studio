import {
  Bot,
  Brain,
  CircleAlert,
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

/** A tool's kind, or the alert a failed step shows in its place. */
export type MobileNativeChatToolGlyphName = NativeChatToolIconName | 'alert'

const GLYPHS: Record<MobileNativeChatToolGlyphName, AppIcon> = {
  alert: CircleAlert,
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
  name: MobileNativeChatToolGlyphName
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
