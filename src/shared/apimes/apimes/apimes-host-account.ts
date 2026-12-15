// APIMes fork layer: whether the paired desktop is signed in to APIMes. Signing in routes Claude Code,
// Codex and the other agents through the Token Plan key (apimes-routing-settings), which the
// phone's Accounts screen can't see in the agents' own account lists, so it asks the desktop.
import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const APIMES_ACCOUNT_STATUS_METHOD = 'apimesAccount.status'

export type ApimesHostAccountStatus = {
  connected: boolean
  /** The key's masked tail, as the desktop's Accounts settings show it. */
  keyHint: string | null
}

/** The desktop's Token Plan usage, as its status bar shows it; null when it is signed out. */
export const APIMES_ACCOUNT_USAGE_METHOD = 'apimesAccount.usage'

/** Switch one Token Plan seat on or off for the unified key, from the phone's Usage tab. */
export const APIMES_ACCOUNT_SET_UNIFIED_SEAT_METHOD = 'apimesAccount.setUnifiedSeat'

export const ApimesSetUnifiedSeatParams = lazyZodSchema(() =>
  z.object({ orderNo: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), enabled: z.boolean() })
)
