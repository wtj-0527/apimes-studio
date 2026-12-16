import * as z from 'zod'
import { isChatAttachmentStorePath } from '../../../../../src/shared/native-chat/attachments/native-chat-text-attachment-references'

// native.file.share's Android open: a chat attachment this shell saved, in an app the user picks.
// Older shells refuse it as params.
export const fileOpenSavedParamsSchema = z.strictObject({
  action: z.literal('openSaved'),
  attachmentPath: z.string().refine(isChatAttachmentStorePath),
  executionHost: z.templateLiteral(['runtime:', z.string().min(1)]).optional()
})

export type BridgeFileOpenSavedParams = Omit<z.infer<typeof fileOpenSavedParamsSchema>, 'action'>

export const fileShareResultSchema = z.strictObject({
  progress: z
    .strictObject({ bytes: z.number().int().nonnegative(), total: z.number().int().nonnegative() })
    .optional()
})
