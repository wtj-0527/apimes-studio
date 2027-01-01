import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const OutputVolumeParams = lazyZodSchema(() =>
  z
    .object({
      level: z.number().int().min(0).max(100).optional(),
      muted: z.boolean().optional()
    })
    .strict()
)
export type VolumeChange = z.infer<typeof OutputVolumeParams>
export type OutputVolume = { level: number; muted: boolean } | 'unsupported' | 'absent' | 'hidden'
