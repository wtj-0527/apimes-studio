import type { OrcaCloudTeamPolicy } from './orca-cloud-team-policy'
import type { ConnectorStudioPlan } from '../bots/connector-access'

export type OrcaCloudCapabilityFlags = Record<string, boolean>

export type OrcaCloudCapabilities = {
  flags: OrcaCloudCapabilityFlags
  refreshedAt: number
  teamPolicy?: OrcaCloudTeamPolicy
  /** The web console's https origin, as auth advertises it (its ticket URLs land there). */
  consoleOrigin?: string
  /** APIMes: the account's Studio plan end and free-trial length, for the connector's access. */
  studioPlan?: ConnectorStudioPlan
}

/**
 * The Relay one-link rollout, resolved per account by Orca Cloud (permille plus an account
 * allowlist on the server); absent means off.
 */
export const APIMES_STUDIO_CLOUD_RELAY_ONE_LINK_FLAG = 'relay.oneLink'

/** Sharing agents with teammates, resolved per account by Orca Cloud; absent means off. */
export const APIMES_STUDIO_CLOUD_TEAM_SHARING_FLAG = 'bots.teamSharing'

/** Feishu/Lark connector rollout, resolved per account by Orca Cloud allowlist; absent means off. */
export const APIMES_STUDIO_CLOUD_LARK_CONNECTOR_FLAG = 'bots.larkConnector'
