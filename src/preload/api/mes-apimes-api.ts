import type {
  ApimesDeviceCode,
  ApimesDevicePoll,
  ApimesStatus,
  ApimesUnifiedSeatResult,
  ApimesUsage
} from '../../shared/mes/apimes/apimes-agent-routing'
import type {
  ApimesAnnouncementReadResult,
  ApimesAnnouncementsResult
} from '../../shared/mes/apimes/apimes-announcements'
import type { ApimesUpdateRequired } from '../../shared/mes/apimes/apimes-update-required'

/** Mes: Settings > AI provider accounts > APIMes; see main/ipc/mes-apimes.ts. */
export type MesApimesApi = {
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
