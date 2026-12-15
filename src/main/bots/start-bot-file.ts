import type { AgentSessionAttachmentStore } from '../native-chat/agent-session-attachments/agent-session-attachment-store'
import { isAgentInlineImagePath } from '../../shared/native-chat/input/composer/agent-inline-image-types'
import { AGENT_SESSION_ATTACHMENT_MAX_BYTES } from '../../shared/agent-session/agent-session-attachments'

export function startBotFile(
  store: AgentSessionAttachmentStore,
  sessionId: string,
  file: { name: string; byteLength: number }
) {
  const limit = isAgentInlineImagePath(file.name)
    ? Math.min(AGENT_SESSION_ATTACHMENT_MAX_BYTES, store.itemFileLimitBytes)
    : store.itemFileLimitBytes
  if (file.byteLength > limit) {
    throw new Error(
      `${file.name} exceeds the ${limit / 1048576} MiB file limit (Settings > Bots, images up to 50 MiB).`
    )
  }
  return store.startUpload({ ...file, callerKey: `bot-chat:${sessionId}`, sessionId })
}
