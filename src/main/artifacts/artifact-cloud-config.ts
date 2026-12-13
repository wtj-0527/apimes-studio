import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { apimesCloud, ApimesCloudServiceUnavailableError } from '../../shared/branding/apimes-cloud'
import { isApimesForkActive } from '../../shared/branding/apimes-fork-mode'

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
  const candidate = override?.trim() || env.APIMES_STUDIO_ARTIFACTS_API_URL?.trim()
  const configured = candidate || apimesCloud().artifactsApiUrl
  if (!configured) {
    throw new ApimesCloudServiceUnavailableError('Sharing')
  }
  const url = new URL(configured)
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  // APIMes: sharing is APIMes-hosted (share.apimes.com), never Orca's.
  const firstPartyDomains = isApimesForkActive() ? ['apimes.com'] : ['onorca.dev', 'orca.dev']
  const firstParty = firstPartyDomains.some(
    (domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`)
  )
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && !packaged)) {
    throw new Error('Artifact API URLs must use HTTPS; local development may use loopback HTTP.')
  }
  if (!firstParty && !loopback) {
    throw new Error(
      `Artifact API URLs must use an ${firstPartyDomains.join(', ')}, or loopback host.`
    )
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
