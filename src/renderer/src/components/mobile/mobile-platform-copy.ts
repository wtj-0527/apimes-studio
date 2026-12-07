import type { Platform } from './MobileHero'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export type InstallCopy = { ctaLabel: string; url: string }

export const ANDROID_INSTALL_GUIDE_URL = 'https://orca.dev/docs/android-apk'

// Mes fork layer: APIMes Studio's phone app ships from its own releases page (Android APK); the
// iOS App Store listing replaces it once it exists.
const APIMES_STUDIO_MOBILE_RELEASES_URL = 'https://github.com/wtj-0527/apimes-studio/releases'

export function getInstallCopy(platform: Platform, t: Translate = translate): InstallCopy {
  return platform === 'ios'
    ? {
        ctaLabel: t('auto.components.mobile.mobile.platform.copy.openAppStore', 'Open App Store'),
        url: APIMES_STUDIO_MOBILE_RELEASES_URL
      }
    : {
        ctaLabel: t('auto.components.mobile.mobile.platform.copy.downloadApk', 'Download APK'),
        url: APIMES_STUDIO_MOBILE_RELEASES_URL
      }
}
