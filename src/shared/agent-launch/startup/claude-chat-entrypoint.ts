import { overlayEnvironmentVariables } from '../../shell/launch/environment-overlay'

export const CLAUDE_ENTRYPOINT_ENV = 'CLAUDE_CODE_ENTRYPOINT'
const APIMES_STUDIO_CLAUDE_CHAT_ENTRYPOINT = 'orca'

/** Only structured chats own this identity; other Claude processes retain their CLI default. */
export function withOrcaClaudeChatEntrypoint(
  env: Readonly<Record<string, string>>,
  platform: NodeJS.Platform
): Record<string, string> {
  return overlayEnvironmentVariables(
    env,
    { [CLAUDE_ENTRYPOINT_ENV]: APIMES_STUDIO_CLAUDE_CHAT_ENTRYPOINT },
    platform
  )
}
