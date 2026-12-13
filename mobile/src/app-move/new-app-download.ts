import { Linking } from 'react-native'
import { fetchAndroidLatestRelease } from '../app-update/apimes-download-update-source'
import { APIMES_STUDIO_MOBILE_DOWNLOAD_URL } from '../../../src/shared/apimes/apimes-studio-downloads'

export const NEW_APP_PLAY_URL = 'https://play.google.com/store/apps/details?id=com.apimes.studio'
const LOOKUP_TIMEOUT_MS = 10_000

async function newAppDownloadUrl(): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS)
  try {
    const release = await fetchAndroidLatestRelease(
      (input, init) => fetch(input, init),
      controller.signal
    )
    return release.apkUrl
  } catch {
    return APIMES_STUDIO_MOBILE_DOWNLOAD_URL
  } finally {
    clearTimeout(timer)
  }
}

/** Opens the newest new-app APK so the browser downloads it, or the download page when it cannot be read. */
export async function openNewAppDownload(): Promise<void> {
  await Linking.openURL(await newAppDownloadUrl()).catch(() => {})
}
