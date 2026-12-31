import type {
  OrcaCloudCapabilities,
  OrcaCloudOrgSummary,
  OrcaProfileCloudSummary
} from '../../../shared/orca-profiles/orca-profiles'

export type OrcaCloudSessionExchangeResponse = {
  accessToken: string
  refreshToken: string
  expiresAt: number
  cloud: OrcaProfileCloudSummary
  organizations?: OrcaCloudOrgSummary[]
  capabilities: OrcaCloudCapabilities
  /** From a refresh that sent this install's machine id, on an auth service that issues it. */
  wakeToken?: OrcaCloudWakeToken
} & OrcaCloudSignInPasses

/** Opens the invite wake socket only; refused as any other token. */
export type OrcaCloudWakeToken = { token: string; expiresAt: number }

/** Tokens the auth service issues beside a sign-in, each good for one thing. Older services issue none. */
export type OrcaCloudSignInPasses = {
  /** The sign-in as the connector cloud takes it, so the access token never reaches it. */
  connectorPass?: OrcaCloudWakeToken
  /** Proves that this computer's key belongs to the sign-in. */
  desktopPass?: OrcaCloudWakeToken
  /** Ties this computer's key to a browser sign-in; given once, with the sign-in. */
  desktopKeyTicket?: OrcaCloudWakeToken
}
