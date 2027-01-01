import { serverNow } from '../../network/server-clock'
import { AuthorizationUnavailable } from './desktop-authorization-response'
import type { OrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import type { OrcaProfileSummary } from '../../../shared/orca-profiles/orca-profiles'
import type { OrcaCloudSession } from '../../orca-profiles/cloud-session/profile-cloud-session-store'
import {
  readFreshOrcaCloudSession,
  refreshAfterRejectedAccessToken
} from '../../orca-profiles/cloud-session/profile-cloud-session-refresh'

const REFRESH_AHEAD_MS = 60_000

async function expiredToken(response: Response) {
  if (response.status !== 401) {
    return false
  }
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined)
  // `account_inactive` is about the account; a new token cannot change it.
  return !!body && typeof body === 'object' && 'error' in body && body.error === 'invalid_token'
}

/** The login to repeat a refused request with; undefined when the refusal stands. */
export async function loginAfterRefusal(
  response: Response,
  config: OrcaCloudAuthConfig,
  root: string,
  profile: OrcaProfileSummary,
  used: OrcaCloudSession
): Promise<OrcaCloudSession | undefined> {
  if (!(await expiredToken(response))) {
    return undefined
  }
  const active = { profile }
  // The shared limit on forced refreshes is for tokens that should still be good.
  const fresh = await (
    used.expiresAt <= serverNow()
      ? readFreshOrcaCloudSession(config, active, root)
      : refreshAfterRejectedAccessToken(config, active, root, used)
  ).catch(() => undefined)
  return fresh?.status === 'found' && fresh.session.accessToken !== used.accessToken
    ? fresh.session
    : undefined
}

/** A login that lasts, before a request that must not be refused for its age. */
export async function lastingLogin(
  config: OrcaCloudAuthConfig,
  root: string,
  profile: OrcaProfileSummary,
  current: OrcaCloudSession
): Promise<OrcaCloudSession> {
  if (current.expiresAt - serverNow() > REFRESH_AHEAD_MS) {
    return current
  }
  const fresh = await readFreshOrcaCloudSession(config, { profile }, root).catch(() => undefined)
  if (fresh) {
    return fresh.status === 'found' ? fresh.session : current
  }
  if (current.expiresAt > serverNow()) {
    return current
  }
  throw new AuthorizationUnavailable()
}

/** Spaces out the polled requests while the login is refused. */
export class LoginHold {
  private until = 0
  private count = 0
  /** `resume` sends at once what waited for the login. */
  constructor(private resume: () => void) {}
  get active() {
    return performance.now() < this.until
  }
  refused(error: unknown) {
    // Requests refused together count once.
    if (
      !this.active &&
      error instanceof Error &&
      (error.message === 'invalid_token' || error.message === 'account_inactive')
    ) {
      this.until = performance.now() + Math.min(300_000, 5000 * 2 ** this.count++)
    }
  }
  /** The saved login changed. It is not known to work yet, so only a wait under way ends. */
  changed() {
    if (this.active) {
      this.accepted()
    }
  }
  /** The service took a request, so the login works. */
  accepted = () => {
    const held = this.active
    this.clear()
    if (held) {
      this.resume()
    }
  }
  clear() {
    this.until = 0
    this.count = 0
  }
}
