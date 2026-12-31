import { basename } from 'node:path'
import { SHARE_BY_ATTACHMENT } from '#shared/bots/sharing/bot-share-rpc-methods'
import { AGENT_SESSION_ATTACHMENT_CHUNK_BYTES } from '#shared/agent-session/agent-session-attachments'
import type { ChatFileWriter } from '#shared/chat-files/chat-file-edit'
import {
  AttachmentReadParams,
  ChatFileCoverParams,
  ChatFileRestoreParams,
  ChatFileSaveParams,
  ChatFileSaveStartParams,
  ChatFileVersionReadParams
} from '#shared/rpc-contract/structured-agent-session/agent-session-attachment-params'
import { readChatFileCover } from '../../../../../native-chat/agent-session-attachments/covers/chat-file-cover'
import { getRuntimeDesktopSurface } from '../../../../construction/runtime-desktop-surface'
import { defineMethod, type RpcContext } from '../../../core'
import { typedByOf } from '../../../callers/rpc-caller-typed-by'
import { MEMBER_SCOPED } from '../../../callers/rpc-method-callers'
import { ownerWriterNaming } from '../subscriptions/structured-agent-session-owner-typist'
import { requireAttachmentStore } from './require-attachment-store'

/** Whoever may send in the chat, a team Member too, may edit its files, under the name their messages carry. */
function writerOf(ctx: RpcContext): ChatFileWriter {
  const by = typedByOf(ctx)
  if (!by) {
    throw new Error('Chat files can only be edited by a person or an agent')
  }
  return by
}

const callers = { phone: 'execution-host', teammate: MEMBER_SCOPED } as const

export const CHAT_FILE_EDIT_METHODS = [
  defineMethod({
    name: 'agentSessionAttachment.saveStart',
    permission: 'workspace',
    share: SHARE_BY_ATTACHMENT,
    callers,
    params: ChatFileSaveStartParams,
    handler: async ({ path, byteLength }, ctx) => {
      const { store, callerKey } = await requireAttachmentStore(ctx)
      // A phone may read back what it stored in its chat, as a copy to download.
      const [sessionId] = await store.claimingSessions(path)
      return store.stageUpload({
        callerKey,
        name: basename(path),
        byteLength,
        ...(sessionId ? { sessionId } : {})
      })
    }
  }),
  defineMethod({
    name: 'agentSessionAttachment.saveVersion',
    permission: 'workspace',
    share: SHARE_BY_ATTACHMENT,
    callers,
    params: ChatFileSaveParams,
    handler: async ({ contentBase64, uploadId, ...request }, ctx) => {
      const { store, callerKey } = await requireAttachmentStore(ctx)
      const by = writerOf(ctx)
      const content =
        uploadId === undefined
          ? Buffer.from(contentBase64 ?? '', 'base64')
          : await store.takeUpload({ callerKey, uploadId })
      const saved = await store.versions.save({ ...request, content, by })
      const naming = ownerWriterNaming(ctx)
      if (saved.status === 'conflict') {
        return { ...saved, by: naming?.(saved.by) ?? saved.by }
      }
      return saved.status === 'saved' && saved.merged && naming
        ? { ...saved, merged: { ...saved.merged, by: naming(saved.merged.by) } }
        : saved
    }
  }),
  defineMethod({
    name: 'agentSessionAttachment.versions',
    permission: 'workspace',
    share: SHARE_BY_ATTACHMENT,
    callers,
    params: AttachmentReadParams,
    handler: async ({ path }, ctx) => {
      const { store } = await requireAttachmentStore(ctx)
      const { versions, ...era } = await store.versions.listFor(path, typedByOf(ctx))
      const naming = ownerWriterNaming(ctx)
      return {
        ...era,
        versions: naming
          ? versions.map((version) => ({ ...version, by: naming(version.by) }))
          : versions
      }
    }
  }),
  defineMethod({
    name: 'agentSessionAttachment.readVersion',
    permission: 'workspace',
    share: SHARE_BY_ATTACHMENT,
    callers,
    params: ChatFileVersionReadParams,
    handler: async ({ path, revision, offset }, ctx) => {
      const { store } = await requireAttachmentStore(ctx)
      const content = await store.versions.read(path, revision)
      const chunk = content.subarray(offset, offset + AGENT_SESSION_ATTACHMENT_CHUNK_BYTES)
      return {
        contentBase64: chunk.toString('base64'),
        size: content.length,
        eof: offset + chunk.length >= content.length
      }
    }
  }),
  defineMethod({
    name: 'agentSessionAttachment.restoreVersion',
    permission: 'workspace',
    share: SHARE_BY_ATTACHMENT,
    callers,
    params: ChatFileRestoreParams,
    handler: async (params, ctx) => {
      const { store } = await requireAttachmentStore(ctx)
      return store.versions.restore({ ...params, by: writerOf(ctx) })
    }
  }),
  defineMethod({
    name: 'agentSessionAttachment.cover',
    permission: 'workspace',
    share: SHARE_BY_ATTACHMENT,
    callers,
    params: ChatFileCoverParams,
    handler: async ({ path, maxEdge }, ctx) => {
      const { store } = await requireAttachmentStore(ctx)
      const { fileThumbnail } = getRuntimeDesktopSurface()
      return readChatFileCover(store.rootDir, path, maxEdge, fileThumbnail)
    }
  })
]
