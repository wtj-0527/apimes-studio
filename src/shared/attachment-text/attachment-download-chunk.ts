import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { ITEM_FILE_MAX_MIB } from '../bots/item-file-limit'
import * as z from 'zod'
import { attachmentTextChunkSchema } from './attachment-text-source'
import { AGENT_SESSION_ATTACHMENT_MAX_BYTES } from '../agent-session/agent-session-attachments'
export const attachmentDownloadChunkSchema = lazyZodSchema(() =>
  attachmentTextChunkSchema
    .extend({
      size: z
        .number()
        .int()
        .nonnegative()
        .max(ITEM_FILE_MAX_MIB * 1024 * 1024),
      fileLimitBytes: z
        .number()
        .int()
        .positive()
        .max(ITEM_FILE_MAX_MIB * 1024 * 1024)
        .optional()
    })
    .refine((chunk) => chunk.size <= (chunk.fileLimitBytes ?? AGENT_SESSION_ATTACHMENT_MAX_BYTES))
)
