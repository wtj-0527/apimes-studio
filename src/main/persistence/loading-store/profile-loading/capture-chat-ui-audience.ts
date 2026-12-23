import {
  NEW_PROFILE_CHAT_UI_LAUNCH_TIP_AUDIENCE,
  parseChatUiLaunchTipAudience,
  type ChatUiLaunchTipAudience
} from '../../../../shared/feature-education/chat-ui-launch-tip-audience'
import { isRecord } from '../../../../shared/orcad-migration/orcad-migration-manifest-fields'
import { savedChatUiWithTerminalDefaultView } from '../../applying-settings/terminal-settings-migrations'
import type { StoreRuntimeState } from '../store-runtime-state'
import * as cohorts from './new-profile-cohort-seeds'
export function captureAudience(
  savedProfile: unknown,
  runtime: Pick<StoreRuntimeState, 'loadNeedsSave'>
): ChatUiLaunchTipAudience {
  const saved = isRecord(savedProfile) ? savedProfile.chatUiLaunchTipAudience : undefined
  const kept = saved === undefined ? null : parseChatUiLaunchTipAudience(saved)
  if (kept) {
    return kept
  }
  // Persist this decision before later settings changes can alter the apparent audience.
  runtime.loadNeedsSave = true
  if (!isRecord(savedProfile) || cohorts.isTelemetryOnlyProfile(savedProfile)) {
    return NEW_PROFILE_CHAT_UI_LAUNCH_TIP_AUDIENCE
  }
  if (saved !== undefined) {
    // Never rederive a damaged audience record from current settings.
    return { version: 1, membership: 'excluded', basis: 'unreadable-record' }
  }
  const settings = isRecord(savedProfile.settings) ? savedProfile.settings : undefined
  // Opt-ins saved with new tabs opening in the terminal were kept on the terminal, so they count as off.
  const chatUiOn =
    settings?.experimentalNativeChat === true && !savedChatUiWithTerminalDefaultView(settings)
  return { version: 1, membership: 'eligible', basis: chatUiOn ? 'chat-ui-on' : 'chat-ui-off' }
}
