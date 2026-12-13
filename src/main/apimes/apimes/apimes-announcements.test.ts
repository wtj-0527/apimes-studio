import { afterEach, beforeEach, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import { unreadApimesAnnouncements } from '../../../shared/apimes/apimes/apimes-announcements'

import {
  listApimesAnnouncements,
  markApimesAnnouncementRead,
  type ApimesAnnouncementsDeps
} from './apimes-announcements'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

function deps(
  status: number,
  body: unknown,
  key: string | null = 'sk-device'
): ApimesAnnouncementsDeps & { calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = []
  return {
    calls,
    key: () => key,
    fetch: async (url, init) => {
      calls.push({ url, init })
      return { status, json: async () => body }
    }
  }
}

const item = {
  id: 12,
  title: '维护通知',
  content: '**今晚**维护',
  notify_mode: 'popup',
  starts_at: '2026-12-08T00:00:00Z',
  created_at: '2026-12-08T08:00:00Z',
  updated_at: '2026-12-08T08:00:00Z'
}

it('lists the account announcements with the device key', async () => {
  const d = deps(200, {
    items: [item, { ...item, id: 11, notify_mode: 'silent', read_at: '2026-12-08T09:00:00Z' }]
  })
  const result = await listApimesAnnouncements(d)
  expect(d.calls[0].url).toBe('https://cloud.apimes.com/v1/app/announcements?channel=desktop')
  expect(d.calls[0].init.method).toBe('GET')
  expect(d.calls[0].init.headers).toMatchObject({ authorization: 'Bearer sk-device' })
  expect(result).toEqual({
    ok: true,
    items: [
      {
        id: 12,
        title: '维护通知',
        content: '**今晚**维护',
        notifyMode: 'popup',
        createdAt: '2026-12-08T08:00:00Z',
        readAt: null
      },
      {
        id: 11,
        title: '维护通知',
        content: '**今晚**维护',
        notifyMode: 'silent',
        createdAt: '2026-12-08T08:00:00Z',
        readAt: '2026-12-08T09:00:00Z'
      }
    ]
  })
  expect(result.ok && unreadApimesAnnouncements(result.items).map((a) => a.id)).toEqual([12])
})

it('asks for the phone platform the paired phone names', async () => {
  const d = deps(200, { items: [] })
  expect(await listApimesAnnouncements(d, 'ios')).toEqual({ ok: true, items: [] })
  expect(d.calls[0].url).toBe('https://cloud.apimes.com/v1/app/announcements?channel=ios')
})

it('reports sign-out, refusals, bad bodies and network failures', async () => {
  const signedOut = deps(200, { items: [] }, null)
  expect(await listApimesAnnouncements(signedOut)).toEqual({ ok: false, error: 'sign_in_required' })
  expect(signedOut.calls).toHaveLength(0)
  expect(await listApimesAnnouncements(deps(401, { error: 'sign_in_required' }))).toEqual({
    ok: false,
    error: 'sign_in_required'
  })
  expect(await listApimesAnnouncements(deps(502, null))).toEqual({ ok: false, error: 'http_502' })
  expect(await listApimesAnnouncements(deps(200, { items: [{ id: 'x' }] }))).toEqual({
    ok: false,
    error: 'invalid_response'
  })
  const offline: ApimesAnnouncementsDeps = {
    key: () => 'sk-device',
    fetch: () => Promise.reject(new Error('offline'))
  }
  expect(await listApimesAnnouncements(offline)).toEqual({ ok: false, error: 'network' })
})

it('marks one read for the account', async () => {
  const d = deps(200, { id: 12 })
  expect(await markApimesAnnouncementRead(d, 12)).toEqual({ ok: true })
  expect(d.calls[0].url).toBe('https://cloud.apimes.com/v1/app/announcements/12/read')
  expect(d.calls[0].init.method).toBe('POST')
  expect(
    await markApimesAnnouncementRead(deps(404, { error: 'announcement_not_found' }), 13)
  ).toEqual({ ok: false, error: 'announcement_not_found' })
})
