import { cleanCloudServiceOrigin } from '../../../shared/network/cloud-service-url'
import { apimesCloud } from '../../../shared/branding/apimes-cloud'

/** Null when no push gateway is configured: phone push stays off. */
export function resolvePushGatewayOrigin(env: NodeJS.ProcessEnv, packaged: boolean): string | null {
  return (
    cleanCloudServiceOrigin(env.APIMES_STUDIO_PUSH_GATEWAY_URL, !packaged) ??
    apimesCloud().pushGatewayUrl
  )
}
