import { useCallback, useEffect, useRef, useState } from 'react'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import {
  unreadApimesAnnouncements,
  type ApimesAnnouncement
} from '../../../../shared/mes/apimes/apimes-announcements'

const POLL_MS = 30 * 60_000
// Refetch when the window shows again at most this often (a user back from the console sees its reads).
const VISIBLE_REFETCH_MS = 5 * 60_000

/** Mes fork layer: the unread apimes.com announcements of the signed-in APIMes account, refreshed
 *  every 30 minutes while the window is visible. Signed out, offline or upstream: none. */
export function useApimesAnnouncements(enabled: boolean): {
  unread: ApimesAnnouncement[]
  markRead: (id: number) => void
} {
  const [unread, setUnread] = useState<ApimesAnnouncement[]>([])
  const lastFetch = useRef(0)

  const refresh = useCallback(async (): Promise<void> => {
    lastFetch.current = Date.now()
    try {
      const result = await window.api.mesApimes.listAnnouncements()
      if (result.ok) {
        setUnread(unreadApimesAnnouncements(result.items))
      } else if (result.error === 'sign_in_required') {
        setUnread([])
      }
    } catch {
      // Keep what is shown; the next poll retries.
    }
  }, [])

  useEffect(() => {
    if (!enabled) {
      return
    }
    void refresh()
    return installWindowVisibilityInterval({
      run: () => void refresh(),
      runOnVisible: () => {
        if (Date.now() - lastFetch.current >= VISIBLE_REFETCH_MS) {
          void refresh()
        }
      },
      intervalMs: POLL_MS
    })
  }, [enabled, refresh])

  const markRead = useCallback((id: number): void => {
    setUnread((items) => items.filter((item) => item.id !== id))
    void window.api.mesApimes.markAnnouncementRead(id).catch(() => undefined)
  }, [])

  return { unread, markRead }
}
