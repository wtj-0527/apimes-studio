import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/** What a client shows of a video, picture or recording before anyone presses it. */
export const ChatFileCoverSchema = lazyZodSchema(() =>
  z.object({
    cover: z
      .object({
        contentBase64: z.string().max(280_000),
        mimeType: z.enum(['image/jpeg', 'image/png']),
        width: z.number().positive(),
        height: z.number().positive()
      })
      .optional(),
    durationSec: z.number().positive().optional()
  })
)
export type ChatFileCover = z.infer<typeof ChatFileCoverSchema>
