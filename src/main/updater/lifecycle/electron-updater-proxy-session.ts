import { session, type AuthInfo, type ClientRequest, type Session } from 'electron'
import type { NetworkProxySettings } from '../../../shared/network/network-proxy'
import {
  answerProxyLoginOnce,
  getElectronProxyCredentialsForChallenge
} from '../../network/electron-proxy-credentials'
import { installElectronProxyRequestGuard } from '../../network/electron-proxy-request-guard'
import {
  applyElectronProxySettings,
  getProxySessionApplicationReadiness
} from '../../network/proxy-settings'

// Must match electron-updater's NET_SESSION_NAME partition and options (out/electronHttpExecutor.js).
const ELECTRON_UPDATER_PARTITION = 'electron-updater'

const rangeSessions = new Map<number, Session>()
let guardedSession: Session | null = null
let latestProxySettings: NetworkProxySettings | null = null

/** Install the guard and publish the first pending policy synchronously before electron-updater runs. */
export function prepareElectronUpdaterProxySession(
  fallbackSettings?: NetworkProxySettings
): Session {
  const settings = latestProxySettings ?? fallbackSettings
  if (!settings) {
    throw new Error('Updater proxy settings are not configured')
  }
  if (!guardedSession) {
    const updaterSession = session.fromPartition(ELECTRON_UPDATER_PARTITION, { cache: false })
    installElectronProxyRequestGuard(updaterSession)
    guardedSession = updaterSession
  } else if (getProxySessionApplicationReadiness(guardedSession) !== false) {
    // Share a pending application and retry only once the previous attempt has failed.
    return guardedSession
  }
  void applyProxyToElectronUpdaterSession(settings)
  return guardedSession
}

async function applyUpdaterProxy(
  proxySession: Session,
  settings: NetworkProxySettings
): Promise<void> {
  try {
    await applyElectronProxySettings(settings, { proxySession })
  } catch {
    console.warn('[updater] failed to apply network proxy settings to updater session')
  }
}

export function createUpdaterRangeSession(slot: number) {
  if (!guardedSession || !latestProxySettings || !Number.isInteger(slot) || slot < 1 || slot > 3) {
    throw new Error('Invalid updater range session')
  }
  if (rangeSessions.has(slot)) {
    throw new Error('Updater range session already in use')
  }
  const proxySession = session.fromPartition(`${ELECTRON_UPDATER_PARTITION}-range-${slot}`, {
    cache: false
  })
  proxySession.setUserAgent(guardedSession.getUserAgent())
  installElectronProxyRequestGuard(proxySession)
  rangeSessions.set(slot, proxySession)
  void applyUpdaterProxy(proxySession, latestProxySettings)
  return {
    session: proxySession,
    authenticate: (request: ClientRequest) => answerProxyLoginOnce(request, proxySession),
    async release() {
      try {
        await proxySession.closeAllConnections()
      } finally {
        rangeSessions.delete(slot)
      }
    }
  }
}

/** electron-updater uses its own partition, so app proxy settings must be applied to it separately. */
export async function applyProxyToElectronUpdaterSession(
  settings: NetworkProxySettings
): Promise<void> {
  const { httpProxyUrl, httpProxyBypassRules } = settings
  latestProxySettings = { httpProxyUrl, httpProxyBypassRules }
  if (!guardedSession) {
    return
  }
  // The session queue serializes writes and the guard follows its newest tail, including failures.
  const policy = latestProxySettings
  await Promise.all(
    [guardedSession, ...rangeSessions.values()].map((target) => applyUpdaterProxy(target, policy))
  )
}

export function handleElectronUpdaterProxyLogin(
  authInfo: AuthInfo,
  callback: (username: string, password: string) => void
): void {
  if (!guardedSession) {
    return
  }
  const credentials = getElectronProxyCredentialsForChallenge(guardedSession, authInfo)
  if (credentials) {
    callback(credentials.username, credentials.password)
  }
}
