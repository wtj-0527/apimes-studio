// APIMes fork layer: the optional Bun AOT runtime (Settings → Experimental) comes from APIMes
// Studio's download site, next to the installers of the same version, instead of Orca's GitHub
// releases. apimes-release.yml builds it on each desktop runner and
// config/scripts/release/apimes/publish-download-site.sh uploads it as
//   /desktop/<channel>/<version>/runtime/apimes-studio-runtime-<platform>-<arch>[.exe]   (+ .sha256)
// The runners build only their own architecture, so only the targets below are published.

import { bunRuntimeAsset } from '../../../shared/runtime/bun-aot-artifacts'
import { APIMES_STUDIO_DOWNLOAD_ORIGIN } from '../../../shared/apimes/apimes-studio-downloads'
import { isApimesForkActive } from '../../../shared/branding/apimes-fork-mode'

/** platform-arch pairs the release workflow builds (Linux and Windows x64, Apple silicon). */
const APIMES_BUN_AOT_TARGETS = new Set(['linux-x64', 'win32-x64', 'darwin-arm64'])

/** Whether APIMes publishes a runtime for this target; always true upstream. */
export function apimesBunAotTargetPublished(platform: string, arch: string): boolean {
  return !isApimesForkActive() || APIMES_BUN_AOT_TARGETS.has(`${platform}-${arch}`)
}

/** The runtime's URL on the download site, or null upstream (Orca's GitHub releases). */
export function apimesBunAotRuntimeUrl(
  appVersion: string,
  platform: string,
  arch: string
): string | null {
  if (!isApimesForkActive()) {
    return null
  }
  const version = appVersion.replace(/^v/, '')
  // Same rule as apimesUpdateChannel (apimes-update-feed.ts, which needs Electron).
  const channel = /-nightly\./.test(version) ? 'nightly' : 'stable'
  return `${APIMES_STUDIO_DOWNLOAD_ORIGIN}/desktop/${channel}/${version}/runtime/${bunRuntimeAsset(platform, arch)}`
}
