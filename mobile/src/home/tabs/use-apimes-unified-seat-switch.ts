// APIMes fork layer: the per-plan 「通用 Key」 switch on the phone's Usage cards, as on the desktop's
// Accounts settings. It shows the new state at once, saves it through the paired desktop (the unified
// key skips a seat switched off), then re-reads usage; a refused or failed save puts it back and says why.
import { useCallback, useEffect, useState } from 'react'
import * as z from 'zod'
import { APIMES_ACCOUNT_SET_UNIFIED_SEAT_METHOD } from '../../../../src/shared/apimes/apimes/apimes-host-account'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

export type ApimesUnifiedSeatSwitch = {
  checked: (orderNo: string, saved: boolean) => boolean
  pending: (orderNo: string) => boolean
  change: (orderNo: string, enabled: boolean) => void
}

const resultSchema = z.union([
  z.object({ ok: z.literal(true), enabled: z.boolean() }),
  z.object({ ok: z.literal(false), error: z.string() })
])

type Override = { enabled: boolean; savedAt: number | null }

/** `readAt` is when the shown usage landed; a read after a save carries its state, so the override goes. */
export function useApimesUnifiedSeatSwitch(options: {
  client: Pick<RpcClient, 'sendRequest'> | null
  readAt: number
  onSaved: () => void
  showToast: (message: string) => void
}): ApimesUnifiedSeatSwitch {
  const { client, readAt, onSaved, showToast } = options
  const t = useMobileTranslation()
  const [overrides, setOverrides] = useState<Record<string, Override>>({})

  useEffect(() => {
    setOverrides((prev) => {
      const kept = Object.entries(prev).filter(([, o]) => o.savedAt === null || o.savedAt >= readAt)
      return kept.length === Object.keys(prev).length ? prev : Object.fromEntries(kept)
    })
  }, [readAt])

  const change = useCallback(
    (orderNo: string, enabled: boolean): void => {
      setOverrides((prev) => ({ ...prev, [orderNo]: { enabled, savedAt: null } }))
      const revert = (error: string | null): void => {
        setOverrides((prev) => {
          const { [orderNo]: _dropped, ...rest } = prev
          return rest
        })
        showToast(
          error === 'sign_in_required'
            ? t(
                'apimes.usage.unifiedSeat.signIn',
                'Sign in to APIMes on your computer again to change this.'
              )
            : t('apimes.usage.unifiedSeat.failed', 'Could not save. Try again.')
        )
      }
      if (!client) {
        revert(null)
        return
      }
      void client.sendRequest(APIMES_ACCOUNT_SET_UNIFIED_SEAT_METHOD, { orderNo, enabled }).then(
        (response) => {
          const parsed = response.ok ? resultSchema.safeParse(response.result) : null
          if (!parsed?.success || !parsed.data.ok) {
            revert(parsed?.success && !parsed.data.ok ? parsed.data.error : null)
            return
          }
          const saved = parsed.data.enabled
          setOverrides((prev) => ({ ...prev, [orderNo]: { enabled: saved, savedAt: Date.now() } }))
          onSaved()
        },
        () => revert(null)
      )
    },
    [client, onSaved, showToast, t]
  )

  const checked = useCallback(
    (orderNo: string, saved: boolean): boolean => overrides[orderNo]?.enabled ?? saved,
    [overrides]
  )
  const pending = useCallback(
    (orderNo: string): boolean => overrides[orderNo]?.savedAt === null,
    [overrides]
  )
  return { checked, pending, change }
}
