// Mes fork layer: the phone has no APIMes identity of its own, so it reads apimes.com
// announcements from its paired desktop, which fetches them with its device key.
import { defineMethod } from '../core'
import {
  APIMES_ANNOUNCEMENTS_LIST_METHOD,
  APIMES_ANNOUNCEMENTS_MARK_READ_METHOD,
  ApimesAnnouncementListParams,
  ApimesAnnouncementReadParams
} from '../../../../shared/mes/apimes/apimes-announcements'

export const APIMES_ANNOUNCEMENT_METHODS = [
  defineMethod({
    name: APIMES_ANNOUNCEMENTS_LIST_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    params: ApimesAnnouncementListParams,
    handler: async (params) => {
      const announcements = await import('../../../mes/apimes/apimes-announcements')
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
      const announcements = await import('../../../mes/apimes/apimes-announcements')
      return announcements.markApimesAnnouncementRead(
        announcements.appApimesAnnouncementsDeps(),
        id
      )
    }
  })
]
