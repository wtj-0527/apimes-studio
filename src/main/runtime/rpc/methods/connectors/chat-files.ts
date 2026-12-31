import { startBotFile } from '../../../../bots/start-bot-file'
import { defineMethod } from '../../core'
import { ChatFilesParams } from '../../../../../shared/rpc-contract/connectors/connector-params'
import { sessionCallerOf } from '../../../orchestration/addressing/orchestration-caller-identity'
import { botOfSession } from '../../../../bots/chats/bot-session-tabs'
import {
  getAgentSessionAttachmentStore,
  getAgentSessionAttachmentClaimer
} from '../../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { getStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { formatNativeChatFileReference } from '../../../../../shared/native-chat/input/composer/agent-image-paste'
import type { AgentJournalMessageItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '../../../../../shared/agent-session/agent-session-attachments'

export const CHAT_FILES_METHOD = defineMethod({
  name: 'connector.chatFiles',
  permission: 'workspace',
  share: 'not-shared',
  callers: { phone: 'refused', teammate: 'refused' },
  params: ChatFilesParams,
  handler: async ({ sessionId, action }, ctx) => {
    const store = getAgentSessionAttachmentStore()
    const host = getStructuredAgentSessionHost()
    const claim = getAgentSessionAttachmentClaimer()
    if (
      !host ||
      !store ||
      !claim ||
      sessionCallerOf(ctx.orchestrationCaller)?.sessionId !== sessionId ||
      !ctx.runtime.parts.bots.records.enabled() ||
      !botOfSession(ctx.runtime.parts.bots.records, sessionId)
    ) {
      throw new Error('Only the current Bot chat can receive these files.')
    }
    const callerKey = `bot-chat:${sessionId}`
    switch (action.kind) {
      case 'start':
        return startBotFile(store, sessionId, action)
      case 'append':
        return store.appendChunk({ ...action, callerKey })
      case 'abort':
        return store.abortUpload({ ...action, callerKey })
      case 'send': {
        if (action.text.toLowerCase().includes(AGENT_SESSION_ATTACHMENTS_DIR_NAME)) {
          throw new Error('Use --file to attach files instead of quoting an attachment path.')
        }
        const destination = await host.captureAgentStartDestination(sessionId)
        if (!destination) {
          throw new Error('This chat is no longer available.')
        }
        const blocks: AgentJournalMessageItem['blocks'] = action.text
          ? [{ type: 'text', text: action.text }]
          : []
        for (const uploadId of action.uploads) {
          const file = await store.commitUpload({ callerKey, uploadId })
          blocks.push({
            type: 'text',
            presentation: 'bot-chat-file',
            text: formatNativeChatFileReference(file.path)
          })
        }
        const body: AgentJournalMessageItem = { kind: 'message', role: 'assistant', blocks }
        await claim(sessionId, body)
        if (
          !(await host.appendAgentStart(
            destination,
            { messageId: `bot-file:${action.replyId}`, body },
            Date.now()
          ))
        ) {
          throw new Error('Chat changed before files could be sent.')
        }
        return { files: action.uploads.length }
      }
    }
  }
})
