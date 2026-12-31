import { peerRangeFields } from '../../apimes/p2p/p2p-diagnostics-contract'
import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { MAX_FILE_RANGE_READ_BYTES } from '../../file-content/file-range-read'
import {
  CHAT_UPLOAD_LIMITS,
  AGENT_SESSION_ATTACHMENT_CHUNK_BASE64_CHARS,
  AGENT_SESSION_ATTACHMENT_MAX_BYTES
} from '../../agent-session/agent-session-attachments'
import { ChatFileAttemptSchema } from '../../chat-files/chat-file-attempt'
import { isValidBase64 } from '../clipboard/clipboard-params'
import { Identifier, SessionId } from './structured-agent-session-identifiers'

const UploadId = lazyZodSchema(() => Identifier('Invalid upload id', 128))

const attachmentUploadFile = () => ({
  name: z.string().min(1).max(1024),
  byteLength: z
    .number()
    .int()
    .nonnegative()
    .max(AGENT_SESSION_ATTACHMENT_MAX_BYTES, 'Attachment is too large')
})

export const AttachmentUploadStartParams = lazyZodSchema(() =>
  z.union([
    z.strictObject({
      sessionId: SessionId,
      pasteId: z.uuid().optional(),
      ...attachmentUploadFile(),
      resume: z.literal(true).optional(),
      byteLength: z.number().int().nonnegative().max(CHAT_UPLOAD_LIMITS.fileBytes)
    }),
    z.strictObject({ item: z.uuid(), ...attachmentUploadFile() })
  ])
)

export const AttachmentUploadAppendParams = lazyZodSchema(() =>
  z
    .object({
      uploadId: UploadId,
      offset: z.number().int().nonnegative(),
      contentBase64: z
        .string()
        .max(AGENT_SESSION_ATTACHMENT_CHUNK_BASE64_CHARS, 'Attachment chunk is too large')
        .refine(isValidBase64, 'Attachment chunk must be base64')
    })
    .strict()
)

export const AttachmentUploadIdParams = lazyZodSchema(() =>
  z.object({ uploadId: UploadId }).strict()
)

export const AttachmentReadParams = lazyZodSchema(() =>
  z.object({ path: z.string().min(1).max(4096) }).strict()
)

const ChatFileBaseParam = lazyZodSchema(() =>
  z.union([
    z.strictObject({ revision: z.number().int().nonnegative() }),
    z.strictObject({ signature: z.string().regex(/^[0-9a-f]{1,8}-[0-9a-f]{1,8}-[0-9a-f]{1,13}$/) }),
    z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/) })
  ])
)

/** Room for an edited chat file too big for one call. */
export const ChatFileSaveStartParams = lazyZodSchema(() =>
  AttachmentReadParams.extend({
    byteLength: z.number().int().nonnegative().max(AGENT_SESSION_ATTACHMENT_MAX_BYTES)
  }).strict()
)

/** An edited chat file: its bytes in the call, or an upload the caller finished sending. */
export const ChatFileSaveParams = lazyZodSchema(() =>
  AttachmentReadParams.extend({
    base: ChatFileBaseParam.optional(),
    contentBase64: AttachmentUploadAppendParams.shape.contentBase64.optional(),
    uploadId: UploadId.optional(),
    attempt: ChatFileAttemptSchema.optional(),
    overwrite: z.literal(true).optional(),
    revive: z.literal(true).optional(),
    aside: z.literal(true).optional(),
    convert: z.literal(true).optional()
  })
    .strict()
    .refine(
      ({ contentBase64, uploadId }) => (contentBase64 === undefined) !== (uploadId === undefined),
      'Give the text or an upload'
    )
)

export const ChatFileVersionReadParams = lazyZodSchema(() =>
  AttachmentReadParams.extend({
    revision: z.number().int().nonnegative(),
    offset: z.number().int().nonnegative().max(AGENT_SESSION_ATTACHMENT_MAX_BYTES)
  }).strict()
)

export const ChatFileRestoreParams = lazyZodSchema(() =>
  AttachmentReadParams.extend({
    revision: z.number().int().nonnegative(),
    base: ChatFileBaseParam.optional(),
    attempt: ChatFileAttemptSchema.optional()
  }).strict()
)

export const ChatFileCoverParams = lazyZodSchema(() =>
  AttachmentReadParams.extend({ maxEdge: z.number().int().min(32).max(1280) }).strict()
)

export const AttachmentTextReadParams = lazyZodSchema(() =>
  AttachmentReadParams.extend({
    offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    length: z.number().int().positive().max(MAX_FILE_RANGE_READ_BYTES),
    ...peerRangeFields(),
    download: z.boolean().optional(),
    expectedSnapshot: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional()
  }).strict()
)
