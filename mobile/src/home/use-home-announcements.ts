import { useCallback, useEffect, useRef, useState } from 'react'
import * as z from 'zod'
import { isApimesForkActive } from '../../../src/shared/branding/apimes-fork-mode'
import {
  APIMES_ANNOUNCEMENTS_LIST_METHOD,
  APIMES_ANNOUNCEMENTS_MARK_READ_METHOD,
  unreadApimesAnnouncements,
  type ApimesAnnouncement
} from '../../../src/shared/apimes/apimes/apimes-announcements'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { Platform } from 'react-native'

// Re-read when Home comes back at most this often.
const REFETCH_MS = 5 * 60_000

const listResult = z.object({
  ok: z.literal(true),
  items: z.array(
    z.object({
      id: z.number(),
      title: z.string(),
      content: z.string(),
      notifyMode: z.enum(['popup', 'silent']),
      createdAt: z.string(),
      readAt: z.string().nullable()
    })
  )
})

/** APIMes fork layer: apimes.com announcements, read from a connected desktop (the phone has no
 *  APIMes account of its own; the desktop asks with its device key). Unread ones, newest first. */
export function useHomeAnnouncements(
  client: RpcClient | null,
  active: boolean
): { unread: ApimesAnnouncement[]; markRead: (id: number) => void } {
  const [unread, setUnread] = useState<ApimesAnnouncement[]>([])
  const lastRead = useRef<{ client: RpcClient; at: number } | null>(null)

  useEffect(() => {
    if (!isApimesForkActive() || !client || !active) {
      return
    }
    const last = lastRead.current
    if (last && last.client === client && Date.now() - last.at < REFETCH_MS) {
      return
    }
    lastRead.current = { client, at: Date.now() }
    let cancelled = false
    void client
      // APIMes lets an operator show an announcement on Android or iOS only.
      .sendRequest(APIMES_ANNOUNCEMENTS_LIST_METHOD, {
        channel: Platform.OS === 'ios' ? 'ios' : 'android'
      })
      .then((res) => {
        if (cancelled || !res.ok) {
          return
        }
        const parsed = listResult.safeParse(res.result)
        if (parsed.success) {
          setUnread(unreadApimesAnnouncements(parsed.data.items))
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [client, active])

  const markRead = useCallback(
    (id: number) => {
      setUnread((items) => items.filter((item) => item.id !== id))
      void client?.sendRequest(APIMES_ANNOUNCEMENTS_MARK_READ_METHOD, { id }).catch(() => undefined)
    },
    [client]
  )

  return { unread, markRead }
}
