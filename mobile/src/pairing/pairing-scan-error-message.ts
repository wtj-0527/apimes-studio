import type { Translate } from '../i18n/mobile-i18n'
import { isApimesStudioDownloadUrl } from '../../../src/shared/apimes/apimes-studio-downloads'

function isOrcaInstallUrl(data: string): boolean {
  try {
    const url = new URL(data.trim())
    const path = url.pathname.replace(/\/$/, '')
    // APIMes fork layer: APIMes Studio desktops show its download site.
    if (isApimesStudioDownloadUrl(url)) {
      return true
    }
    switch (url.origin) {
      case 'https://apps.apple.com':
        return /^\/(?:[a-z]{2}\/)?app\/(?:[^/]+\/)?id6766130217$/.test(path)
      // onorca.dev: desktops released before the move to orca.dev show the old host.
      case 'https://orca.dev':
      case 'https://www.orca.dev':
      case 'https://www.onorca.dev':
      case 'https://onorca.dev':
        return path === '/download/android'
      // Older desktops offered TestFlight and versioned APK downloads.
      case 'https://testflight.apple.com':
        return path === '/join/YjeGMQBA'
      case 'https://github.com':
        // APIMes Studio desktops link its own releases page.
        return (
          path === '/wtj-0527/apimes-studio/releases' ||
          /^\/stablyai\/orca\/releases\/download\/mobile-android-v[^/]+\/app-release\.apk$/.test(
            path
          )
        )
      default:
        return false
    }
  } catch {
    return false
  }
}

export function getPairingScanErrorMessage(data: string, t: Translate): string {
  return isOrcaInstallUrl(data)
    ? t(
        'app.pairScan.downloadCodeScanned',
        'That’s the download code. Scan the pairing code in Settings → Mobile on your computer.'
      )
    : t('app.pairScan.invalidQrCode', 'Not a valid APIMes QR code')
}
