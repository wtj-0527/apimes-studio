import { cardActions } from '../../updater/update-card'
import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const UpdaterCheckParams = lazyZodSchema(() =>
  z.object({
    card: z
      .object({
        action: z.enum(cardActions),
        runtimeId: z.string().min(1).max(256),
        revision: z.string().uuid()
      })
      .optional(),
    includePrerelease: z.boolean().optional(),
    includePerfPrerelease: z.boolean().optional(),
    ignoreUpdateDelay: z.boolean().optional(),
    targetTag: z.string().trim().min(1).max(128).optional()
  })
)

export const UpdaterInstallParams = lazyZodSchema(() =>
  z.object({
    expectedVersion: z.string().trim().min(1).max(128).optional()
  })
)
