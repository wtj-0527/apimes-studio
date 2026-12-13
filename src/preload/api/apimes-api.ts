import type {
  ApimesDeviceCode,
  ApimesDevicePoll,
  ApimesStatus,
  ApimesUnifiedSeatResult,
  ApimesUsage
} from '../../shared/apimes/apimes/apimes-agent-routing'
import type {
  ApimesAnnouncementReadResult,
  ApimesAnnouncementsResult
} from '../../shared/apimes/apimes/apimes-announcements'
import type { ApimesUpdateRequired } from '../../shared/apimes/apimes/apimes-update-required'

/** APIMes: Settings > AI provider accounts > APIMes; see main/ipc/apimes.ts. */
export type ApimesApi = {
  getStatus: () => Promise<ApimesStatus>
  startDeviceLogin: () => Promise<ApimesDeviceCode>
  pollDeviceLogin: (deviceCode: string) => Promise<ApimesDevicePoll>
  connectKey: (apiKey: string) => Promise<ApimesStatus>
  disconnect: () => Promise<ApimesStatus>
  getUsage: () => Promise<ApimesUsage | null>
  /** Switches a Token Plan seat (by order number) on or off for the unified key. */
  setUnifiedSeat: (orderNo: string, enabled: boolean) => Promise<ApimesUnifiedSeatResult>
  /** apimes.com announcements for this device's account (read ones included). */
  listAnnouncements: () => Promise<ApimesAnnouncementsResult>
  markAnnouncementRead: (id: number) => Promise<ApimesAnnouncementReadResult>
  /** What APIMes requires before this install keeps working (null = nothing). */
  getUpdateRequired: () => Promise<ApimesUpdateRequired | null>
  onUpdateRequired: (callback: (required: ApimesUpdateRequired | null) => void) => () => void
}
