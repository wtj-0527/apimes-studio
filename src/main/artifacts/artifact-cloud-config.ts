import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { MES_CLOUD, MesCloudServiceUnavailableError } from '../../shared/branding/mes-cloud'

const PRODUCTION_ARTIFACTS_API_URL = MES_CLOUD.artifactsApiUrl

function isPackaged(): boolean {
  try {
    return getAppEnvironment().isPackaged()
  } catch {
    return false
  }
}

export function resolveArtifactCloudApiUrl(
  override?: string,
  env: NodeJS.ProcessEnv = process.env,
  packaged = isPackaged()
): string {
  const candidate = override?.trim() || env.ORCA_ARTIFACTS_API_URL?.trim()
  const configured = candidate || PRODUCTION_ARTIFACTS_API_URL
  if (!configured) {
    throw new MesCloudServiceUnavailableError('Sharing')
  }
  const url = new URL(configured)
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  const firstParty = ['onorca.dev', 'orca.dev'].some(
    (domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`)
  )
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && !packaged)) {
    throw new Error('Artifact API URLs must use HTTPS; local development may use loopback HTTP.')
  }
  if (!firstParty && !loopback) {
    throw new Error('Artifact API URLs must use an onorca.dev, orca.dev, or loopback host.')
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Artifact API URL must be an origin without credentials, paths, or parameters.')
  }
  return url.origin
}

export function allowsArtifactCloudAuthOverride(
  env: NodeJS.ProcessEnv = process.env,
  packaged = isPackaged()
): boolean {
  return env.NODE_ENV !== 'production' && !packaged
}
