import { APIMES_PRODUCT_NAME } from '../../../shared/branding/apimes-brand'
import { isPerfPrereleaseAppVersion } from '../../../shared/app-lifecycle/identity/app-version'
import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'
import {
  serverReleaseRepo,
  serverReleaseTag,
  serverReleaseVersion
} from './server-release-identity'
import {
  compareVersions,
  isPrereleaseVersion,
  isValidVersion
} from '../../updater/releases/updater-fallback'
import { resolveOrcadReleaseBaseUrl } from './orcad-release-source'

const RELEASE_AGE_FETCH_TIMEOUT_MS = 8_000
const RELEASE_LIST_PAGE_SIZE = 50
const GITHUB_API_HEADERS = {
  Accept: 'application/vnd.github+json',
  'User-Agent': APIMES_PRODUCT_NAME
}

export type OrcadUpdatePolicyFetch = (input: string, init?: RequestInit) => Promise<Response>

export type DatedOrcadRelease = { version: string; publishedAtMs: number }

function parsePublishedAtMs(body: unknown): number | null {
  if (
    typeof body !== 'object' ||
    body === null ||
    ('draft' in body && body.draft === true) ||
    !('published_at' in body) ||
    typeof body.published_at !== 'string'
  ) {
    return null
  }
  const ms = Date.parse(body.published_at)
  return Number.isFinite(ms) ? ms : null
}

async function fetchGithubJson(
  path: string,
  fetchFn: OrcadUpdatePolicyFetch,
  signal?: AbortSignal
): Promise<unknown> {
  try {
    const base = resolveOrcadReleaseBaseUrl().fixtureOrigin ?? 'https://api.github.com'
    const timeout = AbortSignal.timeout(RELEASE_AGE_FETCH_TIMEOUT_MS)
    const response = await fetchFn(`${base}${path}`, {
      headers: GITHUB_API_HEADERS,
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return null
    }
    return await response.json()
  } catch {
    return null
  }
}

export async function fetchOrcadReleasePublishedAtMs(
  tag: string,
  fetchFn: OrcadUpdatePolicyFetch,
  signal?: AbortSignal
): Promise<number | null> {
  const release = await fetchGithubJson(
    `/repos/${serverReleaseRepo()}/releases/tags/${encodeURIComponent(serverReleaseTag(tag))}`,
    fetchFn,
    signal
  )
  if (
    isApimesForkActive() &&
    (!release ||
      typeof release !== 'object' ||
      !('tag_name' in release) ||
      typeof release.tag_name !== 'string' ||
      serverReleaseVersion(release.tag_name, 'name' in release ? release.name : null) !==
        tag.replace(/^v/, ''))
  ) {
    return null
  }
  return parsePublishedAtMs(release)
}

export async function fetchQualifyingOrcadReleases(
  includePrerelease: boolean,
  fetchFn: OrcadUpdatePolicyFetch,
  signal?: AbortSignal
): Promise<DatedOrcadRelease[] | null> {
  const releases: DatedOrcadRelease[] = []
  for (let page = 1; page <= 10; page++) {
    const body = await fetchGithubJson(
      `/repos/${serverReleaseRepo()}/releases?per_page=${RELEASE_LIST_PAGE_SIZE}${page > 1 ? `&page=${page}` : ''}`,
      fetchFn,
      signal
    )
    if (!Array.isArray(body)) {
      return null
    }
    for (const item of body) {
      const publishedAtMs = parsePublishedAtMs(item)
      if (publishedAtMs === null || typeof item.tag_name !== 'string') {
        continue
      }
      const version = serverReleaseVersion(item.tag_name.trim(), item.name)
      if (
        !version ||
        !isValidVersion(version) ||
        isPerfPrereleaseAppVersion(version) ||
        (!includePrerelease && isPrereleaseVersion(version))
      ) {
        continue
      }
      releases.push({ version, publishedAtMs })
    }
    if (body.length < RELEASE_LIST_PAGE_SIZE) {
      return releases
    }
  }
  return null
}

/** Matches desktop's minimumVersion delay bypass: allow the lowest release >= minimum when none has aged out. */
export function isLowestMinimumReleaseExemption(
  releases: readonly DatedOrcadRelease[],
  appVersion: string,
  minimumVersion: string,
  normalized: string,
  cutoffMs: number
): boolean {
  const qualifying = releases.filter(
    (entry) =>
      compareVersions(entry.version, minimumVersion) >= 0 &&
      compareVersions(entry.version, appVersion) > 0
  )
  if (qualifying.length === 0 || qualifying.some((entry) => entry.publishedAtMs <= cutoffMs)) {
    return false
  }
  const lowest = qualifying.reduce((min, entry) =>
    compareVersions(entry.version, min.version) < 0 ? entry : min
  )
  return compareVersions(lowest.version, normalized) === 0
}
