import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { cleanCloudServiceOrigin } from '../../shared/network/cloud-service-url'
import { apimesCloud } from '../../shared/branding/apimes-cloud'

// The connector's canonical host. connector.onorca.dev still serves the same service, so released
// desktops that default to it keep working.
export const DEFAULT_CONNECTOR_ORIGIN = 'https://connector.orca.dev'

/** The connector service origin; null when this build has none (APIMes: APIMes hosts no connector,
 *  and the cloud session must never be sent to another vendor's server). */
export function resolveConnectorOrigin(env: NodeJS.ProcessEnv, packaged: boolean): string | null {
  return (
    cleanCloudServiceOrigin(env.APIMES_STUDIO_CONNECTOR_URL, !packaged) ??
    apimesCloud().connectorUrl
  )
}

export function currentConnectorOrigin(): string | null {
  return process.env.APIMES_STUDIO_CONNECTOR_URL?.trim()
    ? resolveConnectorOrigin(process.env, getAppEnvironment().isPackaged())
    : apimesCloud().connectorUrl
}
