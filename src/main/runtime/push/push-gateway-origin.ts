import { cleanCloudServiceOrigin } from '../../../shared/network/cloud-service-url'
import { MES_CLOUD } from '../../../shared/branding/mes-cloud'

/** Null when no push gateway is configured: phone push stays off. */
export function resolvePushGatewayOrigin(env: NodeJS.ProcessEnv, packaged: boolean): string | null {
  return cleanCloudServiceOrigin(env.ORCA_PUSH_GATEWAY_URL, !packaged) ?? MES_CLOUD.pushGatewayUrl
}
