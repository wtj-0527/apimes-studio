// APIMes fork layer: the phone has no APIMes identity of its own, so it reads apimes.com
// announcements from its paired desktop, which fetches them with its device key, and asks whether
// that desktop is signed in to APIMes at all.
import { defineMethod } from '../core'
import type { ApimesUsage } from '../../../../shared/apimes/apimes/apimes-agent-routing'
import {
  APIMES_ANNOUNCEMENTS_LIST_METHOD,
  APIMES_ANNOUNCEMENTS_MARK_READ_METHOD,
  ApimesAnnouncementListParams,
  ApimesAnnouncementReadParams
} from '../../../../shared/apimes/apimes/apimes-announcements'
import {
  APIMES_ACCOUNT_STATUS_METHOD,
  APIMES_ACCOUNT_USAGE_METHOD,
  type ApimesHostAccountStatus
} from '../../../../shared/apimes/apimes/apimes-host-account'

export const APIMES_ANNOUNCEMENT_METHODS = [
  defineMethod({
    name: APIMES_ANNOUNCEMENTS_LIST_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    params: ApimesAnnouncementListParams,
    handler: async (params) => {
      const announcements = await import('../../../apimes/apimes/apimes-announcements')
      return announcements.listApimesAnnouncements(
        announcements.appApimesAnnouncementsDeps(),
        params?.channel ?? 'desktop'
      )
    }
  }),
  defineMethod({
    name: APIMES_ANNOUNCEMENTS_MARK_READ_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    params: ApimesAnnouncementReadParams,
    handler: async ({ id }) => {
      const announcements = await import('../../../apimes/apimes/apimes-announcements')
      return announcements.markApimesAnnouncementRead(
        announcements.appApimesAnnouncementsDeps(),
        id
      )
    }
  }),
  defineMethod({
    name: APIMES_ACCOUNT_STATUS_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async (): Promise<ApimesHostAccountStatus> => {
      const [{ apimesFeedbackStore }, { apimesStatus }] = await Promise.all([
        import('../../../apimes/feedback/apimes-feedback-store'),
        import('../../../apimes/apimes/apimes-routing-settings')
      ])
      // A headless host has no settings store: it is signed out.
      const store = apimesFeedbackStore()
      if (!store) {
        return { connected: false, keyHint: null }
      }
      const status = apimesStatus(store.getSettings())
      return { connected: status.connected, keyHint: status.keyHint }
    }
  }),
  defineMethod({
    name: APIMES_ACCOUNT_USAGE_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async (): Promise<ApimesUsage | null> => {
      const { readStoredApimesUsage } =
        await import('../../../apimes/feedback/apimes-feedback-store')
      return readStoredApimesUsage()
    }
  })
]
