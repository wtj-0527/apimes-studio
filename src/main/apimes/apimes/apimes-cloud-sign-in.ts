// APIMes fork layer (docs/apimes/FORK.md): one APIMes sign-in also signs this profile in to the APIMes
// Studio cloud account (artifact sharing, skill sharing, phone relay). APIMes opens the cloud session
// for this device's own APIMes key (POST /v1/desktop/auth/key-session), so no second browser
// trip is needed; the session is then committed exactly like a browser sign-in's.
import { errorMessage } from '#shared/errors/error-message'
import type { ConnectCurrentOrcaProfileResult } from '../../../shared/orca-profiles/orca-profiles'
import type { OrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import {
  normalizeSessionResponse,
  OrcaCloudRequestError
} from '../../orca-profiles/cloud-auth/profile-cloud-client'
import { beginCloudConnectAttempt } from '../../orca-profiles/cloud-auth/profile-cloud-connect-attempts'
import { getCurrentOrcaProfileAuthStatus } from '../../orca-profiles/cloud-auth/profile-cloud-service'
import {
  commitExchangedCloudSession,
  type CloudSessionCommitGuards
} from '../../orca-profiles/cloud-session/profile-cloud-session-commit'
import type { OrcaCloudSessionExchangeResponse } from '../../orca-profiles/cloud-session/profile-cloud-session-exchange'
import { apimesDeviceLabel } from './apimes-device-label'
import { ensureActiveOrcaProfile } from '../../apimes-profiles/profile-index-store'

/** APIMes deleted this key: removed from My devices, or ended by a new password. */
export const DEVICE_SIGNED_OUT = 'device_signed_out'

const KEY_SESSION_TIMEOUT_MS = 30_000

/** The key-session endpoint beside the account's other desktop-auth endpoints. */
export function apimesKeySessionEndpoint(config: Pick<OrcaCloudAuthConfig, 'apiBaseUrl'>): string {
  return new URL('/v1/desktop/auth/key-session', `${config.apiBaseUrl}/`).toString()
}

export async function exchangeApimesKeySession(
  config: Pick<OrcaCloudAuthConfig, 'apiBaseUrl'>,
  apimesKey: string,
  localProfileId: string,
  fetchImpl: typeof fetch = fetch
): Promise<OrcaCloudSessionExchangeResponse> {
  const response = await fetchImpl(apimesKeySessionEndpoint(config), {
    method: 'POST',
    headers: { authorization: `Bearer ${apimesKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ localProfileId, device: await apimesDeviceLabel() }),
    // Redirects could carry the key elsewhere.
    redirect: 'error',
    signal: AbortSignal.timeout(KEY_SESSION_TIMEOUT_MS)
  })
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    const code =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : undefined
    throw new OrcaCloudRequestError(response.status, code)
  }
  return normalizeSessionResponse(await response.json())
}

export async function signInCurrentOrcaProfileWithApimesKey(
  userDataPath: string,
  config: OrcaCloudAuthConfig,
  apimesKey: string,
  guards: CloudSessionCommitGuards = {},
  fetchImpl?: typeof fetch
): Promise<ConnectCurrentOrcaProfileResult> {
  const active = ensureActiveOrcaProfile(userDataPath)
  const attempt = beginCloudConnectAttempt()
  const auth = () => getCurrentOrcaProfileAuthStatus(userDataPath)
  let exchange: OrcaCloudSessionExchangeResponse
  try {
    exchange = await exchangeApimesKeySession(config, apimesKey, active.profile.id, fetchImpl)
  } catch (error) {
    const signedOut =
      error instanceof OrcaCloudRequestError && error.errorCode === DEVICE_SIGNED_OUT
    return {
      status: 'failed',
      auth: auth(),
      error: signedOut ? DEVICE_SIGNED_OUT : errorMessage(error)
    }
  }
  const outcome = await commitExchangedCloudSession({
    config,
    profileId: active.profile.id,
    userDataPath,
    attempt,
    exchange,
    guards
  })
  if (outcome.status === 'cancelled') {
    return { status: 'cancelled', auth: auth() }
  }
  if (outcome.status === 'refused') {
    return { status: 'failed', auth: auth(), error: outcome.error }
  }
  return {
    status: 'connected',
    auth: auth(),
    activeProfileId: outcome.list.activeProfileId,
    profiles: outcome.list.profiles
  }
}
