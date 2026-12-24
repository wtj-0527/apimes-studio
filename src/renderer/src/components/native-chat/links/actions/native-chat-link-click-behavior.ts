import { detectLanguage } from '../../../../../../shared/editor-language/editor-language-detect'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import {
  terminalLinkClickBehaviorFor,
  type TerminalLinkClickBehavior
} from '@/components/terminal-pane/links/gestures/terminal-link-click-behavior'

/** Preserve direct link opens for profiles that disabled terminal popovers before click actions existed. */
export function nativeChatPlainLinkClickBehavior(
  settings:
    | Pick<
        GlobalSettings,
        | 'terminalLinkClickBehavior'
        | 'terminalLinkActionPopoverEnabled'
        | 'terminalLinkClickBehaviorExplicit'
      >
    | null
    | undefined,
  filePath?: string
): TerminalLinkClickBehavior {
  const behavior =
    settings?.terminalLinkClickBehavior === undefined
      ? settings?.terminalLinkActionPopoverEnabled === false
        ? 'open'
        : 'actions'
      : terminalLinkClickBehaviorFor(settings)
  if (
    behavior === 'actions' &&
    !settings?.terminalLinkClickBehaviorExplicit &&
    filePath &&
    detectLanguage(filePath) === 'markdown'
  ) {
    return 'open'
  }
  return behavior
}
