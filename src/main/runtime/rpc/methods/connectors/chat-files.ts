import { stat } from 'node:fs/promises'
import { mediaFileKind } from '../../../../../shared/file-preview/media-mime-types'
import { isAgentInlineImagePath } from '../../../../../shared/native-chat/input/composer/agent-inline-image-types'
import type { AgentSessionAttachmentStore } from '../../../../native-chat/agent-session-attachments/agent-session-attachment-store'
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

const KEPT_AS_SENT_MAX_BYTES = 10 * 1024 * 1024

/** The agent can write in the chat's folder, so a document is kept as sent before anyone edits it. */
async function keepSentVersions(
  store: AgentSessionAttachmentStore,
  paths: readonly string[]
): Promise<void> {
  for (const path of paths) {
    if (isAgentInlineImagePath(path) || mediaFileKind(path)) {
      continue
    }
    const size = await stat(path).then(
      ({ size }) => size,
      () => Infinity
    )
    if (size <= KEPT_AS_SENT_MAX_BYTES) {
      await store.versions.observe(path).catch((error: unknown) => {
        console.warn('[chat-files] could not keep a file as it was sent', error)
      })
    }
  }
}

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
      !ctx.runtime.bots.enabled() ||
      !botOfSession(ctx.runtime.bots, sessionId)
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
      case 'update': {
        if (!(await store.claimingSessions(action.path)).includes(sessionId)) {
          throw new Error('That file is not in this chat.')
        }
        const saved = await store.versions.save({
          path: action.path,
          base: { revision: action.base },
          content: await store.takeUpload({ callerKey, uploadId: action.uploadId }),
          by: { by: 'agent' },
          sessionId
        })
        if (saved.status === 'conflict') {
          throw new Error(
            `Someone changed the file; it is now version ${saved.revision}. Read ${action.path} again, keep their changes, then retry with --base ${saved.revision}.`
          )
        }
        if (saved.status !== 'saved') {
          throw new Error('That file is no longer in this chat.')
        }
        return { path: action.path, version: saved.revision, merged: saved.merged !== undefined }
      }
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
        const paths: string[] = []
        for (const uploadId of action.uploads) {
          const file = await store.commitUpload({ callerKey, uploadId })
          paths.push(file.path)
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
        await keepSentVersions(store, paths)
        return { files: action.uploads.length, paths }
      }
    }
  }
})
