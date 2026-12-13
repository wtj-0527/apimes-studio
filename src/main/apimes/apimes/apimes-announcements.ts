// APIMes fork layer: reads apimes.com announcements and marks them read with this device's APIMes
// key (APIMes module tokenplan/studioapp, cloud.apimes.com/v1/app/announcements). Read state is
// the account's, shared with the console's bell. Signed out there is nothing to show.
import { z } from 'zod'
import { apimesCloud } from '../../../shared/branding/apimes-cloud'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type {
  ApimesAnnouncement,
  ApimesAnnouncementChannel,
  ApimesAnnouncementReadResult,
  ApimesAnnouncementsResult
} from '../../../shared/apimes/apimes/apimes-announcements'
import { currentApimesKey } from './apimes-cloud-account'
import { apimesFeedbackStore } from '../feedback/apimes-feedback-store'
import { getMainHttpClient } from '../../network/http-client'

const TIMEOUT_MS = 15_000
const MAX_ITEMS = 50

export type ApimesAnnouncementsDeps = {
  key: () => string | null
  fetch: (
    url: string,
    init: RequestInit
  ) => Promise<{ status: number; json: () => Promise<unknown> }>
}

const ListBody = lazyZodSchema(() =>
  z.object({
    items: z.array(
      z.object({
        id: z.number().int().positive(),
        title: z.string(),
        content: z.string(),
        notify_mode: z.string(),
        created_at: z.string(),
        read_at: z.string().nullish()
      })
    )
  })
)

const ErrorBody = lazyZodSchema(() => z.object({ error: z.string() }))

function announcementsUrl(): string {
  return `${apimesCloud().accountApiBaseUrl}/v1/app/announcements`
}

async function call(
  deps: ApimesAnnouncementsDeps,
  url: string,
  method: 'GET' | 'POST'
): Promise<{ ok: true; body: unknown } | { ok: false; error: string }> {
  const key = deps.key()
  if (!key) {
    return { ok: false, error: 'sign_in_required' }
  }
  try {
    const response = await deps.fetch(url, {
      method,
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    const body: unknown = await response.json().catch(() => null)
    if (response.status >= 200 && response.status < 300) {
      return { ok: true, body }
    }
    const parsed = ErrorBody.safeParse(body)
    return { ok: false, error: parsed.success ? parsed.data.error : `http_${response.status}` }
  } catch {
    return { ok: false, error: 'network' }
  }
}

export async function listApimesAnnouncements(
  deps: ApimesAnnouncementsDeps,
  channel: ApimesAnnouncementChannel = 'desktop'
): Promise<ApimesAnnouncementsResult> {
  const result = await call(deps, `${announcementsUrl()}?channel=${channel}`, 'GET')
  if (!result.ok) {
    return result
  }
  const parsed = ListBody.safeParse(result.body)
  if (!parsed.success) {
    return { ok: false, error: 'invalid_response' }
  }
  const items: ApimesAnnouncement[] = parsed.data.items.slice(0, MAX_ITEMS).map((item) => ({
    id: item.id,
    title: item.title,
    content: item.content,
    notifyMode: item.notify_mode === 'popup' ? 'popup' : 'silent',
    createdAt: item.created_at,
    readAt: item.read_at ?? null
  }))
  return { ok: true, items }
}

export async function markApimesAnnouncementRead(
  deps: ApimesAnnouncementsDeps,
  id: number
): Promise<ApimesAnnouncementReadResult> {
  const result = await call(deps, `${announcementsUrl()}/${id}/read`, 'POST')
  return result.ok ? { ok: true } : result
}

/** This app's own key and network stack: the desktop's proxy policy (the settings store is set
 *  at startup; a headless host has none, so it is signed out). */
export function appApimesAnnouncementsDeps(): ApimesAnnouncementsDeps {
  return {
    key: () => {
      const store = apimesFeedbackStore()
      if (!store) {
        return null
      }
      try {
        return currentApimesKey(store)
      } catch {
        return null
      }
    },
    fetch: (url, init) => getMainHttpClient().fetch(url, init)
  }
}
