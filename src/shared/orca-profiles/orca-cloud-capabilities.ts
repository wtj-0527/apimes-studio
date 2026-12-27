import type { OrcaCloudTeamPolicy } from './orca-cloud-team-policy'
import type { ConnectorStudioPlan } from '../bots/connector-access'

export type OrcaCloudCapabilityFlags = Record<string, boolean>

export type OrcaCloudCapabilities = {
  flags: OrcaCloudCapabilityFlags
  refreshedAt: number
  refreshedAtSource?: 'server' | 'fallback'
  receivedAt?: number
  teamPolicy?: OrcaCloudTeamPolicy
  /** The web console's https origin, as auth advertises it (its ticket URLs land there). */
  consoleOrigin?: string
  /** APIMes: the account's Studio plan end and free-trial length, for the connector's access. */
  desktopTrial?: boolean
  planExpiresAt?: number
  studioPlan?: ConnectorStudioPlan
  /** APIMes: whether this one sign-in proved the account's email; absent from a server that doesn't say. */
  emailVerified?: boolean
}

/**
 * The Relay one-link rollout, resolved per account by Orca Cloud (permille plus an account
 * allowlist on the server); absent means off.
 */
export const APIMES_STUDIO_CLOUD_RELAY_ONE_LINK_FLAG = 'relay.oneLink'

/** Sharing agents with teammates, resolved per account by Orca Cloud; absent means off. */
export const APIMES_STUDIO_CLOUD_TEAM_SHARING_FLAG = 'bots.teamSharing'

/** Phones signed in to the account opening its computers, resolved per account; absent means off. */
export const APIMES_STUDIO_CLOUD_PHONE_SIGN_IN_FLAG = 'mobile.signInWithPass'

/** Feishu/Lark connector off switch: on when absent, off for an account Orca Cloud sends false to. */
export const APIMES_STUDIO_CLOUD_LARK_CONNECTOR_FLAG = 'bots.larkConnector'

/** Telegram connector off switch: on when absent, off for an account Orca Cloud sends false to. */
export const APIMES_STUDIO_CLOUD_TELEGRAM_CONNECTOR_FLAG = 'bots.telegramConnector'

/**
 * One Relay link per computer for the agents it shares, resolved per account; absent means off. The
 * owner's account and the teammate's must both have it, else each shared agent keeps its own link.
 */
export const APIMES_STUDIO_CLOUD_SHARED_HOST_ONE_LINK_FLAG = 'bots.sharedHostOneLink'
