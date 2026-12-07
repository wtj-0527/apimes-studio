import * as z from 'zod'
import { APIMES_STUDIO_ANDROID_LATEST_URL } from '../../../src/shared/mes/apimes-studio-downloads'
import type { AppUpdateCheckResult, AppUpdateSource } from './app-update-source'
import { isNewerReleaseVersion } from './app-update-source'

// Mes fork layer: Android APKs are published on APIMes Studio's download site, not on GitHub (the
// repository is private). mobile-android-release.yml writes android/latest.json after the APK.

type Fetch = typeof fetch

const androidLatestSchema = z.looseObject({
  version: z.string().min(1),
  apkUrl: z.url({ protocol: /^https$/ })
})

export type AndroidLatestRelease = {
  readonly version: string
  readonly apkUrl: string
}

/** The newest APK on the download site. Throws when the manifest cannot be read. */
export async function fetchAndroidLatestRelease(
  fetchImpl: Fetch,
  signal: AbortSignal
): Promise<AndroidLatestRelease> {
  // no-store: the manifest is replaced in place on every release.
  const reply = await fetchImpl(APIMES_STUDIO_ANDROID_LATEST_URL, { signal, cache: 'no-store' })
  if (!reply.ok) {
    throw new Error(`android latest HTTP ${reply.status}`)
  }
  const { version, apkUrl } = androidLatestSchema.parse(await reply.json())
  return { version, apkUrl }
}

export function createApimesDownloadUpdateSource(fetchImpl: Fetch): AppUpdateSource {
  return {
    async check(installedVersion, signal): Promise<AppUpdateCheckResult> {
      const latest = await fetchAndroidLatestRelease(fetchImpl, signal)
      return isNewerReleaseVersion(latest.version, installedVersion)
        ? { kind: 'available', version: latest.version, url: latest.apkUrl }
        : { kind: 'current' }
    }
  }
}
