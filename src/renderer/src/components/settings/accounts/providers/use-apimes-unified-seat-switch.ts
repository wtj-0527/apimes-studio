// APIMes fork layer: the per-plan 「通用 Key」 switch. The switch shows the new state at once, saves it
// to APIMes (the unified key skips a seat switched off), then re-reads usage; a refused or failed
// save puts it back and says why.
import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import type { ApimesUsageSeat } from '../../../../../../shared/apimes/apimes/apimes-agent-routing'

export type ApimesUnifiedSeatSwitch = {
  /** The switch state to show; null hides the switch (no order number, or an older APIMes). */
  checked: (seat: ApimesUsageSeat) => boolean | null
  pending: (seat: ApimesUsageSeat) => boolean
  change: (seat: ApimesUsageSeat, enabled: boolean) => void
}

export function useApimesUnifiedSeatSwitch(onChanged?: () => void): ApimesUnifiedSeatSwitch {
  const t = useTranslate()
  const [overrides, setOverrides] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState<Record<string, boolean>>({})

  const checked = useCallback(
    (seat: ApimesUsageSeat): boolean | null => {
      if (!seat.orderNo || seat.unifiedEnabled === null) {
        return null
      }
      return overrides[seat.orderNo] ?? seat.unifiedEnabled
    },
    [overrides]
  )

  const change = useCallback(
    (seat: ApimesUsageSeat, enabled: boolean): void => {
      const orderNo = seat.orderNo
      if (!orderNo) {
        return
      }
      setOverrides((prev) => ({ ...prev, [orderNo]: enabled }))
      setSaving((prev) => ({ ...prev, [orderNo]: true }))
      const done = (): void => setSaving((prev) => ({ ...prev, [orderNo]: false }))
      const revert = (): void =>
        setOverrides((prev) => {
          const next = { ...prev }
          delete next[orderNo]
          return next
        })
      void window.api.apimes.setUnifiedSeat(orderNo, enabled).then(
        (result) => {
          done()
          if (!result.ok) {
            revert()
            toast.error(
              result.error === 'sign_in_required'
                ? t('apimes.apimes.unifiedSeat.signIn', 'Sign in to APIMes again to change this.')
                : t('apimes.apimes.unifiedSeat.failed', 'Could not save. Try again.')
            )
            return
          }
          setOverrides((prev) => ({ ...prev, [orderNo]: result.enabled }))
          onChanged?.()
        },
        () => {
          done()
          revert()
          toast.error(t('apimes.apimes.unifiedSeat.failed', 'Could not save. Try again.'))
        }
      )
    },
    [onChanged, t]
  )

  const pending = useCallback(
    (seat: ApimesUsageSeat): boolean => Boolean(seat.orderNo && saving[seat.orderNo]),
    [saving]
  )
  return { checked, pending, change }
}
