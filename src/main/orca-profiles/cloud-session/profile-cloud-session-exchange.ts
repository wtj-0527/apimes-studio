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
  /** This computer's key as the request told it. */
  computerKey?: string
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

/** What one sign-in goes on with after an answer: a pass it once had stays, spent or not, so an answer
 *  without one never makes it look like a sign-in from a service that issues none. */
export function keptSignInPasses(
  answer: OrcaCloudSignInPasses,
  before: OrcaCloudSignInPasses
): OrcaCloudSignInPasses {
  return {
    connectorPass: answer.connectorPass ?? before.connectorPass,
    desktopPass: answer.desktopPass,
    desktopKeyTicket: answer.desktopKeyTicket ?? before.desktopKeyTicket
  }
}

/** The token the connector cloud gets. Only a sign-in that never had a pass, so one from a service that
 *  issues none, sends its access token; null while the pass it had is spent. */
export function connectorTokenOf(
  session: { accessToken: string } & OrcaCloudSignInPasses,
  now: number
): string | null {
  const { connectorPass } = session
  if (!connectorPass) {
    return session.accessToken
  }
  return connectorPass.expiresAt > now ? connectorPass.token : null
}
