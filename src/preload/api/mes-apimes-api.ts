import type {
  ApimesDeviceCode,
  ApimesDevicePoll,
  ApimesStatus,
  ApimesUsage
} from '../../shared/mes/apimes/apimes-agent-routing'

/** Mes: Settings > AI provider accounts > APIMes; see main/ipc/mes-apimes.ts. */
export type MesApimesApi = {
  getStatus: () => Promise<ApimesStatus>
  startDeviceLogin: () => Promise<ApimesDeviceCode>
  pollDeviceLogin: (deviceCode: string) => Promise<ApimesDevicePoll>
  connectKey: (apiKey: string) => Promise<ApimesStatus>
  disconnect: () => Promise<ApimesStatus>
  getUsage: () => Promise<ApimesUsage | null>
}
