import { followsStableChannel } from './apimes-stable-channel'
import { app, net } from 'electron'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { apimesCloud } from '../../shared/branding/apimes-cloud'
import { isApimesForkActive } from '../../shared/branding/apimes-fork-mode'
import { compareVersions } from './releases/updater-fallback'
import {
  APIMES_STUDIO_DOWNLOAD_PAGE_URL,
  apimesUpdateChannel,
  type ApimesUpdateChannel
} from '../../shared/apimes/apimes-studio-downloads'

// APIMes fork layer: APIMes updates come from its download site, not from Orca's GitHub
// releases. The release workflow (.github/workflows/apimes-release.yml) publishes each build to
// <feed>/<channel>/<version>/ with electron-updater's manifests (latest*.yml) and replaces
// <feed>/<channel>/latest.json last, so latest.json only names builds whose files are all there.
// macOS builds wait for Apple's notarization and join later, so latest.json names their version
// separately (macVersion); a Mac follows that one.

export function apimesUpdatesAvailable(): boolean {
  return app.isPackaged && apimesCloud().updateFeedUrl !== null
}

export function apimesUpdateFeedUrl(): string {
  const url = apimesCloud().updateFeedUrl
  if (!url) {
    throw new Error('APIMes has no update feed configured.')
  }
  return url
}

/** Pinned tags, local builds and remote-server targets name Orca's GitHub releases; APIMes has none. */
export function apimesPinnedReleasesAvailable(): boolean {
  return !isApimesForkActive()
}

export {
  apimesUpdateChannel,
  type ApimesUpdateChannel
} from '../../shared/apimes/apimes-studio-downloads'

export type ApimesFeedResolution =
  | { state: 'newer'; version: string; url: string; macSigned: boolean }
  | { state: 'current' }

type FetchLike = (url: string, init: { signal: AbortSignal }) => Promise<Response>

const FETCH_TIMEOUT_MS = 8000

/** <feed>/<channel>/latest.json, written by publish-download-site.sh. */
const desktopLatestSchema = lazyZodSchema(() =>
  z.looseObject({
    version: z.string().regex(/^[0-9A-Za-z.+-]{1,64}$/),
    macVersion: z
      .string()
      .regex(/^[0-9A-Za-z.+-]{1,64}$/)
      .optional(),
    macSigned: z.boolean().optional()
  })
)

type FeedLatest = { version: string; macSigned: boolean }

async function readFeedLatest(
  feedBase: string,
  channel: ApimesUpdateChannel,
  fetchImpl: FetchLike,
  platform: NodeJS.Platform
): Promise<FeedLatest> {
  const res = await fetchImpl(`${feedBase}/${channel}/latest.json`, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  })
  if (!res.ok) {
    throw new Error(`APIMes update manifest HTTP ${res.status}`)
  }
  const parsed = desktopLatestSchema.safeParse(await res.json())
  if (!parsed.success) {
    throw new Error('APIMes update manifest has no version')
  }
  // Manifests from before macVersion list every system at one version.
  const version =
    platform === 'darwin' ? (parsed.data.macVersion ?? parsed.data.version) : parsed.data.version
  return { version, macSigned: parsed.data.macSigned === true }
}

/**
 * Nightlies from before the first stable release (0.0.0-nightly.N) are what the home page handed
 * out, so they move to the stable channel once it has a build. Later nightlies are numbered above
 * the last stable release (apimes-release.yml) and stay on nightly.
 */
export function isPreStableNightly(version: string): boolean {
  return version.startsWith('0.0.0-nightly.')
}

/** Reads <feed>/<channel>/latest.json and pins the newer build's folder, if there is one. */
export async function resolveApimesReleaseFeed(
  currentVersion: string,
  feedBase: string = apimesUpdateFeedUrl(),
  fetchImpl: FetchLike = (url, init) => net.fetch(url, { ...init, cache: 'no-store' }),
  platform: NodeJS.Platform = process.platform
): Promise<ApimesFeedResolution> {
  const stableOnly = followsStableChannel()
  if (!stableOnly && isPreStableNightly(currentVersion)) {
    // No stable build yet (404) or an unreadable one: keep following nightly.
    const stable = await readFeedLatest(feedBase, 'stable', fetchImpl, platform).catch(() => null)
    if (stable && compareVersions(stable.version, currentVersion) > 0) {
      return {
        state: 'newer',
        version: stable.version,
        url: `${feedBase}/stable/${stable.version}`,
        macSigned: stable.macSigned
      }
    }
  }
  const channel = stableOnly ? 'stable' : apimesUpdateChannel(currentVersion)
  const { version, macSigned } = await readFeedLatest(feedBase, channel, fetchImpl, platform)
  // A test installation may only graduate to a stable release, even if the feed is misconfigured.
  if (
    (stableOnly || /^0\.0\.4-test\.\d+$/.test(currentVersion)) &&
    !/^\d+\.\d+\.\d+$/.test(version)
  ) {
    return { state: 'current' }
  }
  if (compareVersions(version, currentVersion) <= 0) {
    return { state: 'current' }
  }
  return { state: 'newer', version, url: `${feedBase}/${channel}/${version}`, macSigned }
}

// macOS installs an update through Squirrel.Mac, which only accepts a build signed with the same
// Developer ID as the running app. Until APIMes is notarized, a Mac build is replaced by
// downloading the new dmg; the update card then offers the download page instead of "Update".
let manualInstall = false

export function setApimesManualInstall(resolution: ApimesFeedResolution): void {
  manualInstall =
    resolution.state === 'newer' && process.platform === 'darwin' && !resolution.macSigned
}

export function isApimesManualInstall(): boolean {
  return isApimesForkActive() && manualInstall
}

/** Where a manual install downloads APIMes (the APIMes home page lists every installer). */
export { APIMES_STUDIO_DOWNLOAD_PAGE_URL as APIMES_STUDIO_DOWNLOAD_PAGE } from '../../shared/apimes/apimes-studio-downloads'

/** Status fields that send an unsigned Mac build's user to the download page. */
export function apimesManualInstallStatus(): { externallyManaged?: true; releaseUrl?: string } {
  return isApimesManualInstall()
    ? { externallyManaged: true, releaseUrl: APIMES_STUDIO_DOWNLOAD_PAGE_URL }
    : {}
}

// The update-downloaded hook in updater-events.ts records the package for apimes-installed-update-cleanup.ts.
export { noteDownloadedUpdate } from './apimes-installed-update-cleanup'
