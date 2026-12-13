// APIMes fork layer: apimes.com announcements as APIMes Studio shows them (APIMes module
// tokenplan/studioapp, GET cloud.apimes.com/v1/app/announcements with this device's key). The
// desktop fetches them; the phone reads them from its paired desktop over RPC.
import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export type ApimesAnnouncement = {
  id: number
  title: string
  /** The console's Markdown. */
  content: string
  /** `popup`: the console pops it up; `silent`: bell only. */
  notifyMode: 'popup' | 'silent'
  createdAt: string
  readAt: string | null
}

export type ApimesAnnouncementsResult =
  | { ok: true; items: ApimesAnnouncement[] }
  | { ok: false; error: string }

export type ApimesAnnouncementReadResult = { ok: true } | { ok: false; error: string }

export const APIMES_ANNOUNCEMENTS_LIST_METHOD = 'apimesAnnouncements.list'
export const APIMES_ANNOUNCEMENTS_MARK_READ_METHOD = 'apimesAnnouncements.markRead'

export const ApimesAnnouncementReadParams = lazyZodSchema(() =>
  z.object({ id: z.number().int().positive() })
)

/** Where the announcements are shown: APIMes lets an operator pick desktop, Android and iOS. */
export type ApimesAnnouncementChannel = 'desktop' | 'android' | 'ios'

/** The phone names its own platform; the desktop asks for itself. */
export const ApimesAnnouncementListParams = lazyZodSchema(() =>
  z.object({ channel: z.enum(['desktop', 'android', 'ios']).optional() }).nullish()
)

/** The unread ones, newest first (the order APIMes answers in). */
export function unreadApimesAnnouncements(
  items: readonly ApimesAnnouncement[]
): ApimesAnnouncement[] {
  return items.filter((item) => item.readAt === null)
}
