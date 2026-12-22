import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { isTuiAgent } from '../../agent-launch/catalog/tui-agent-config'
import { HISTORY_SIZE, MAX_KEY, MAX_PINS } from '../../apimes/apimes/apimes-model-favorites'

const agent = lazyZodSchema(() => z.string().refine(isTuiAgent))
const key = lazyZodSchema(() =>
  z
    .string()
    .max(MAX_KEY)
    .regex(/^(apimes|own):.+$/)
)
export const ModelFavoritesRead = lazyZodSchema(() => z.strictObject({ agent }))
export const ModelFavoritesWrite = lazyZodSchema(() =>
  z.strictObject({
    agent,
    key,
    action: z.enum(['pin', 'unpin', 'remove', 'record'])
  })
)
export const ModelFavoritesReply = lazyZodSchema(() =>
  z.object({
    revision: z.number().int().nonnegative(),
    pins: z.array(key).max(MAX_PINS),
    recent: z.array(key).max(HISTORY_SIZE),
    merged: z.object({ pins: z.array(key), recent: z.array(key).max(HISTORY_SIZE) }).optional()
  })
)
