import {
  transferFile,
  type Transfer
} from '../../../../src/shared/agent-session/resumable-attachment-transfer'
import * as z from 'zod'
import { throwAsInterrupted } from './resume-interrupted-upload'
import {
  agentSessionAttachmentAppends,
  agentSessionAttachmentUploadDestination,
  base64DecodedByteLength,
  type AgentSessionAttachmentUploadCommitResult
} from '../../../../src/shared/agent-session/agent-session-attachments'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'

const storedAttachmentSchema = z.looseObject({
  path: z.string(),
  name: z.string(),
  byteLength: z.number()
})

const uploadSlotSchema = z.looseObject({
  uploadId: z.string(),
  receivedBytes: z.number().optional(),
  committed: storedAttachmentSchema.optional()
})

const attachmentUploadStart = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'agent-session-attachment.upload-start',
    method: 'agentSessionAttachment.uploadStart',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('agent-session-attachment-upload-slot', uploadSlotSchema)
  })
)

const attachmentUploadAppend = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'agent-session-attachment.upload-append',
    method: 'agentSessionAttachment.uploadAppend',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('agent-session-attachment-chunk-appended', z.unknown())
  })
)

const attachmentUploadCommit = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'agent-session-attachment.upload-commit',
    method: 'agentSessionAttachment.uploadCommit',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('agent-session-attachment-stored', storedAttachmentSchema)
  })
)

/** Its own outcome is discarded: the failure that brought the caller here is the one to report. */
const attachmentUploadAbort = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'agent-session-attachment.upload-abort-or-skip',
    method: 'agentSessionAttachment.uploadAbort',
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('agent-session-attachment-upload-aborted', z.unknown())
  })
)

type MobileAgentSessionAttachmentRpcSender = Parameters<typeof attachmentUploadStart.request>[0]

export async function uploadMobileAgentSessionAttachment(
  client: MobileAgentSessionAttachmentRpcSender,
  args: {
    sessionId: string
    name: string
    base64: string
    pasteId?: string
    /** False once the file was removed or handed over; nothing more is sent but the abort. */
    live?: () => boolean
  },
  onAbortFailure?: (abort: () => Promise<unknown>) => void
): Promise<AgentSessionAttachmentUploadCommitResult> {
  // Phone pastes share a reconnect budget outside the individual requests.
  const options = args.pasteId ? { failWhenDisconnected: true } : undefined
  const { uploadId, committed } = attachmentUploadStart.interpret(
    await attachmentUploadStart.request(
      client,
      {
        ...agentSessionAttachmentUploadDestination(args.sessionId),
        ...(args.pasteId ? { pasteId: args.pasteId } : {}),
        name: args.name,
        byteLength: base64DecodedByteLength(args.base64)
      },
      options
    )
  )
  if (args.pasteId && committed) {
    return committed
  }
  const checkLive = () => {
    if (args.live?.() === false) {
      throw new Error('cancel')
    }
  }
  try {
    for (const chunk of agentSessionAttachmentAppends(args.base64)) {
      checkLive()
      attachmentUploadAppend.interpret(
        await attachmentUploadAppend.request(client, { uploadId, ...chunk }, options)
      )
    }
    checkLive()
    return attachmentUploadCommit.interpret(
      await attachmentUploadCommit.request(client, { uploadId }, options)
    )
  } catch (error) {
    const abort = () => attachmentUploadAbort.request(client, { uploadId }, options)
    await abort().catch(() => onAbortFailure?.(abort))
    throw error
  }
}

export function uploadStagedChatFile(
  client: MobileAgentSessionAttachmentRpcSender,
  args: {
    sessionId: string
    name: string
    key: string
    size: number
    resume: boolean
    pipelined: boolean
    previous?: number
    paused?: () => boolean
    read: Transfer['read']
    progress: Transfer['progress']
    cancelled: Transfer['cancelled']
  }
) {
  const options = { failWhenDisconnected: true }
  return transferFile({
    ...args,
    start: async () =>
      attachmentUploadStart.interpret(
        await attachmentUploadStart
          .request(
            client,
            {
              ...agentSessionAttachmentUploadDestination(args.sessionId),
              name: args.name,
              byteLength: args.size,
              ...(args.resume ? { pasteId: args.key, resume: true } : {})
            },
            options
          )
          .catch(throwAsInterrupted)
      ),
    append: async (uploadId, offset, contentBase64) => {
      const reply = await attachmentUploadAppend
        .request(client, { uploadId, offset, contentBase64 }, options)
        .catch(throwAsInterrupted)
      return z.object({ receivedBytes: z.number() }).parse(attachmentUploadAppend.interpret(reply))
        .receivedBytes
    },
    commit: async (uploadId) =>
      attachmentUploadCommit.interpret(
        await attachmentUploadCommit
          .request(client, { uploadId }, options)
          .catch(throwAsInterrupted)
      ),
    abort: (uploadId) => attachmentUploadAbort.request(client, { uploadId }, options)
  })
}
