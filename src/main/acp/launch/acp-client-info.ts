import { APIMES_PRODUCT_NAME } from '../../../shared/branding/apimes-brand'
import type { Implementation } from '../generated/acp-protocol.generated'
import type { AcpLaunchSpec } from './acp-launch-contract'

export const APIMES_STUDIO_ACP_CLIENT_INFO: Implementation = {
  name: APIMES_PRODUCT_NAME,
  version: '1'
}

/** The identity initialize sends to a spec's agent. */
export function acpClientInfo(
  spec: Pick<AcpLaunchSpec, 'clientInfo'>,
  fallback: Implementation = APIMES_STUDIO_ACP_CLIENT_INFO
): Implementation {
  return spec.clientInfo ?? fallback
}
