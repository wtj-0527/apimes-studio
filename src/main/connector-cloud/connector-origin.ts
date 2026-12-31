import { cleanCloudServiceOrigin } from '#shared/network/cloud-service-url'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { apimesCloud } from '../../shared/branding/apimes-cloud'
import { isApimesForkActive } from '../../shared/branding/apimes-fork-mode'
import type { ConnectorAccess } from '../../shared/bots/connector-access'

// The connector's canonical host. connector.onorca.dev still serves the same service, so released
// desktops that default to it keep working.
export const DEFAULT_CONNECTOR_ORIGIN = 'https://connector.orca.dev'

/** The connector service origin; null when this build has none. */
export function resolveConnectorOrigin(env: NodeJS.ProcessEnv, packaged: boolean): string | null {
  return (
    cleanCloudServiceOrigin(env.APIMES_STUDIO_CONNECTOR_URL, !packaged) ?? builtInConnectorOrigin()
  )
}

export function currentConnectorOrigin(): string | null {
  return process.env.APIMES_STUDIO_CONNECTOR_URL?.trim()
    ? resolveConnectorOrigin(process.env, getAppEnvironment().isPackaged())
    : builtInConnectorOrigin()
}

function builtInConnectorOrigin(): string | null {
  return apimesCloud().connectorUrl
}

/** Whether a development connector address is set; it may connect an account the service hasn't flagged. */
export function connectorOriginOverridden(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.APIMES_STUDIO_CONNECTOR_URL?.trim())
}

/** Whether this host offers no connector service: none in this build, or none for this account. */
export function connectorServiceOff(
  cloud: { plan: { access: () => ConnectorAccess } } | null
): boolean {
  // Only APIMes gates its connector on the account; upstream's is on whenever it has an address.
  return (
    currentConnectorOrigin() === null ||
    (isApimesForkActive() && cloud?.plan.access().state === 'off')
  )
}
