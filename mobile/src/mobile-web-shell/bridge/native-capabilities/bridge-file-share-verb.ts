import { MAX_FILE_RANGE_READ_BYTES } from '../../../../../src/shared/file-content/file-range-read'
import { attachmentTextChunkSchema } from '../../../../../src/shared/attachment-text/attachment-text-source'
import {
  filePreviewForPath,
  streamsPreviewByRange
} from '../../../../../src/shared/file-preview/file-preview-kind'
import { isRecord } from '../../../../../src/shared/validation/record'
import * as z from 'zod'
import { isChatAttachmentStorePath } from '../../../../../src/shared/native-chat/attachments/native-chat-text-attachment-references'

// native.file.share's Android open: a chat attachment this shell saved, in an app the user picks.
// Older shells refuse it as params.
export const fileOpenSavedParamsSchema = z.strictObject({
  action: z.literal('openSaved'),
  attachmentPath: z.string().refine(isChatAttachmentStorePath),
  executionHost: z.templateLiteral(['runtime:', z.string().min(1)]).optional(),
  // The file's version once it was edited in its chat; older shells refuse it as params.
  revision: z.number().int().positive().optional()
})

// `folder` shows the file in its folder; older shells refuse it as params.
const savedAttachment = fileOpenSavedParamsSchema.extend({ folder: z.literal(true).optional() })

const workspaceFolder = z.strictObject({
  action: z.literal('openSaved'),
  worktreeId: z.string().min(1),
  relativePath: z.string().min(1),
  executionHost: fileOpenSavedParamsSchema.shape.executionHost
})
export type BridgeFileOpenSavedParams =
  | Omit<z.infer<typeof savedAttachment>, 'action'>
  | Omit<z.infer<typeof workspaceFolder>, 'action'>

export const fileShareResultSchema = z.strictObject({
  media: attachmentTextChunkSchema.optional(),
  // Only answers folderSupport: older pages refuse a field they do not know.
  opensFolders: z.boolean().optional(),
  progress: z
    .strictObject({
      bytes: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      state: z.enum(['running', 'waiting', 'paused', 'changed', 'done']).optional()
    })
    .optional()
})

/** The chat a download started in, in a notification's terms, and the message its file is in. */
export type ChatFileSource = {
  paneKey: string
  worktreeId?: string
  executionHost?: string
  threadId?: string
  itemId?: string
}

// As native.pdf.view, for any file: the shell downloads it and opens the system share sheet. Cancel abandons a download the user walked away from.
const downloadTarget = z
  .union([
    fileOpenSavedParamsSchema.extend({ action: z.literal('open') }),
    z.strictObject({
      action: z.literal('open'),
      worktreeId: z.string().min(1),
      relativePath: z.string().min(1),
      executionHost: z.templateLiteral(['runtime:', z.string().min(1)]).optional(),
      save: z.literal(true)
    })
  ])
  .optional()
export const fileShareParamsSchema = z.union([
  fileOpenSavedParamsSchema
    .extend({
      action: z.literal('readSavedMedia'),
      offset: z.number().int().nonnegative(),
      length: z.number().int().positive().max(MAX_FILE_RANGE_READ_BYTES)
    })
    .refine(({ attachmentPath }) => streamsPreviewByRange(filePreviewForPath(attachmentPath))),
  z.strictObject({ action: z.literal('progress'), target: downloadTarget }),
  // `source` is a ChatFileSource, read as a notification's data is; older shells refuse it as params.
  fileOpenSavedParamsSchema.extend({
    action: z.literal('open'),
    source: z.custom<ChatFileSource>(isRecord).optional()
  }),
  z.strictObject({
    action: z.literal('open'),
    worktreeId: z.string().min(1),
    relativePath: z.string().min(1),
    executionHost: z.templateLiteral(['runtime:', z.string().min(1)]).optional(),
    save: z.literal(true).optional()
  }),
  z.strictObject({ action: z.literal('cancel'), target: downloadTarget }),
  // Whether an app on this phone opens folders; older shells refuse it as params.
  z.strictObject({ action: z.literal('folderSupport') }),
  savedAttachment,
  workspaceFolder
])
