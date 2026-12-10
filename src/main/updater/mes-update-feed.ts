import { app, net } from 'electron'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { mesCloud } from '../../shared/branding/mes-cloud'
import { isMesForkActive } from '../../shared/branding/mes-fork-mode'
import { compareVersions } from './releases/updater-fallback'

// Mes fork layer: APIMes Studio updates come from its download site, not from Orca's GitHub
// releases. The release workflow (.github/workflows/apimes-release.yml) publishes each build to
// <feed>/<channel>/<version>/ with electron-updater's manifests (latest*.yml) and replaces
// <feed>/<channel>/latest.json last, so latest.json only names builds whose files are all there.

export function mesUpdatesAvailable(): boolean {
  return app.isPackaged && mesCloud().updateFeedUrl !== null
}

export function mesUpdateFeedUrl(): string {
  const url = mesCloud().updateFeedUrl
  if (!url) {
    throw new Error('APIMes Studio has no update feed configured.')
  }
  return url
}

/** Pinned tags, local builds and remote-server targets name Orca's GitHub releases; Mes has none. */
export function mesPinnedReleasesAvailable(): boolean {
  return !isMesForkActive()
}

export type MesUpdateChannel = 'stable' | 'nightly'

/** Nightly builds (0.0.0-nightly.N) follow the nightly channel; versioned builds follow stable. */
export function mesUpdateChannel(version: string): MesUpdateChannel {
  return /-nightly\./.test(version) ? 'nightly' : 'stable'
}

export type MesFeedResolution =
  | { state: 'newer'; version: string; url: string; macSigned: boolean }
  | { state: 'current' }

type FetchLike = (url: string, init: { signal: AbortSignal }) => Promise<Response>

const FETCH_TIMEOUT_MS = 8000

/** <feed>/<channel>/latest.json, written by publish-download-site.sh. */
const desktopLatestSchema = lazyZodSchema(() =>
  z.looseObject({
    version: z.string().regex(/^[0-9A-Za-z.+-]{1,64}$/),
    macSigned: z.boolean().optional()
  })
)

type FeedLatest = { version: string; macSigned: boolean }

async function readFeedLatest(
  feedBase: string,
  channel: MesUpdateChannel,
  fetchImpl: FetchLike
): Promise<FeedLatest> {
  const res = await fetchImpl(`${feedBase}/${channel}/latest.json`, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  })
  if (!res.ok) {
    throw new Error(`APIMes Studio update manifest HTTP ${res.status}`)
  }
  const parsed = desktopLatestSchema.safeParse(await res.json())
  if (!parsed.success) {
    throw new Error('APIMes Studio update manifest has no version')
  }
  return { version: parsed.data.version, macSigned: parsed.data.macSigned === true }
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
export async function resolveMesReleaseFeed(
  currentVersion: string,
  feedBase: string = mesUpdateFeedUrl(),
  fetchImpl: FetchLike = (url, init) => net.fetch(url, { ...init, cache: 'no-store' })
): Promise<MesFeedResolution> {
  if (isPreStableNightly(currentVersion)) {
    // No stable build yet (404) or an unreadable one: keep following nightly.
    const stable = await readFeedLatest(feedBase, 'stable', fetchImpl).catch(() => null)
    if (stable && compareVersions(stable.version, currentVersion) > 0) {
      return {
        state: 'newer',
        version: stable.version,
        url: `${feedBase}/stable/${stable.version}`,
        macSigned: stable.macSigned
      }
    }
  }
  const channel = mesUpdateChannel(currentVersion)
  const { version, macSigned } = await readFeedLatest(feedBase, channel, fetchImpl)
  if (compareVersions(version, currentVersion) <= 0) {
    return { state: 'current' }
  }
  return { state: 'newer', version, url: `${feedBase}/${channel}/${version}`, macSigned }
}

// macOS installs an update through Squirrel.Mac, which only accepts a build signed with the same
// Developer ID as the running app. Until APIMes Studio is notarized, a Mac build is replaced by
// downloading the new dmg; the update card then offers the download page instead of "Update".
let manualInstall = false

export function setMesManualInstall(resolution: MesFeedResolution): void {
  manualInstall =
    resolution.state === 'newer' && process.platform === 'darwin' && !resolution.macSigned
}

export function isMesManualInstall(): boolean {
  return isMesForkActive() && manualInstall
}

/** Where a manual install downloads APIMes Studio (the APIMes home page lists every installer). */
export { APIMES_STUDIO_DOWNLOAD_PAGE_URL as MES_STUDIO_DOWNLOAD_PAGE } from '../../shared/mes/apimes-studio-downloads'
