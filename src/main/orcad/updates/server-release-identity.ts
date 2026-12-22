import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import { isValidAppVersion } from '../../../shared/app-lifecycle/identity/app-version'
import { MAIN_RELEASE_REPO, normalizeTagToVersion } from '../../../shared/updater/release-channel'

export function serverReleaseRepo(): string {
  return isApimesForkActive() ? 'wtj-0527/apimes-studio' : MAIN_RELEASE_REPO
}

// RPC pins remain v<semver> so older clients and policy gates can compare them.
export function serverReleaseTag(pin: string): string {
  if (!isApimesForkActive()) {
    return pin
  }
  const version = normalizeTagToVersion(pin)
  if (!isValidAppVersion(version) || !/^\d/.test(version)) {
    throw new Error('Invalid server release version')
  }
  return /^\d+\.\d+\.\d+-nightly\.\d+$/.test(version) ? 'apimes-nightly' : `apimes-v${version}`
}

export function serverReleaseVersion(tag: string, title?: unknown): string | null {
  if (!isApimesForkActive()) {
    return normalizeTagToVersion(tag)
  }
  const version =
    tag === 'apimes-nightly' && typeof title === 'string'
      ? /^APIMes Studio (\d+\.\d+\.\d+-nightly\.\d+) \([a-f0-9]{7}\)$/.exec(title)?.[1]
      : tag.startsWith('apimes-v')
        ? tag.slice('apimes-v'.length)
        : null
  return version &&
    /^\d/.test(version) &&
    isValidAppVersion(version) &&
    serverReleaseTag(version) === tag
    ? version
    : null
}

const SAFE_TAG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/
export function releaseTagVersion(tag: string): string {
  if (!SAFE_TAG_PATTERN.test(tag) || tag.includes('..')) {
    throw new Error(`Invalid release tag: ${JSON.stringify(tag)}`)
  }
  if (!isValidAppVersion(tag)) {
    throw new Error(`Release tag ${JSON.stringify(tag)} is not a valid app version.`)
  }
  return normalizeTagToVersion(tag)
}
