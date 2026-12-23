import { AUTOMATIC_UPDATE_MODES } from '../../updater/automatic-update-mode'
import { UPDATE_DELAY_DAY_OPTIONS } from '../../updater/update-delay'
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

export const UpdaterPreferencesParams = lazyZodSchema(() =>
  z.union([
    z.strictObject({ mode: z.enum(AUTOMATIC_UPDATE_MODES) }),
    z.strictObject({
      delayDays: z
        .number()
        .int()
        .refine((days) => UPDATE_DELAY_DAY_OPTIONS.includes(days))
    })
  ])
)
export type UpdatePreference = z.infer<typeof UpdaterPreferencesParams>

export const UpdaterInstallParams = lazyZodSchema(() =>
  z.object({
    expectedVersion: z.string().trim().min(1).max(128).optional()
  })
)
