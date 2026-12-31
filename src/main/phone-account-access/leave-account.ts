import * as z from 'zod'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { THIS_COMPUTER_PATH } from '../../shared/connector-computer-contract'
import { APIMES_STUDIO_CLOUD_PHONE_SIGN_IN_FLAG } from '../../shared/orca-profiles/orca-cloud-capabilities'
import { requestConnector } from '../connector-cloud/connector-cloud-request'
import { resolveConnectorOrigin } from '../connector-cloud/connector-origin'
import { mainSessionFetch } from '../network/main-session-fetch'
import { serverNow } from '../network/server-clock'
import { connectorTokenOf } from '../orca-profiles/cloud-session/profile-cloud-session-exchange'
import type { OrcaCloudSession } from '../orca-profiles/cloud-session/profile-cloud-session-store'
import { loadOrCreateHostInstallationId } from '../runtime/hosts/platform-probe/host-descriptor'

// Signing out waits for this, so not long.
const TIMEOUT_MS = 3_000

/** Takes this computer off the list on the account's phones, asked as the sign-in that is about to end,
 *  since its token counts no more after. Never fails. Unreached, the computer stays listed as off. */
export async function leaveAccount(
  userDataPath: string,
  session: OrcaCloudSession,
  fetchImpl: typeof globalThis.fetch = mainSessionFetch
): Promise<void> {
  if (session.capabilities?.flags?.[APIMES_STUDIO_CLOUD_PHONE_SIGN_IN_FLAG] !== true) {
    return
  }
  const machineId = await loadOrCreateHostInstallationId(userDataPath).catch(() => null)
  const token = connectorTokenOf(session, serverNow())
  if (machineId && token !== null) {
    await requestConnector(
      {
        token,
        fetchImpl,
        timeoutMs: TIMEOUT_MS,
        method: 'DELETE',
        url: `${resolveConnectorOrigin(process.env, getAppEnvironment().isPackaged())}${THIS_COMPUTER_PATH}`,
        headers: { 'x-apimes-studio-machine-id': machineId }
      },
      z.undefined()
    )
  }
}
