import type { Platform } from './MobileHero'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import {
  APIMES_STUDIO_ANDROID_INSTALL_GUIDE_URL,
  APIMES_STUDIO_IOS_APP_STORE_URL,
  APIMES_STUDIO_MOBILE_DOWNLOAD_URL
} from '../../../../shared/apimes/apimes-studio-downloads'

export type InstallCopy = { ctaLabel: string; url: string }

// APIMes fork layer: upstream's guide is on orca.dev, which APIMes Studio never opens (apimes-links.ts).
export const ANDROID_INSTALL_GUIDE_URL = APIMES_STUDIO_ANDROID_INSTALL_GUIDE_URL

export function getInstallCopy(platform: Platform, t: Translate = translate): InstallCopy {
  return platform === 'ios'
    ? {
        ctaLabel: t('auto.components.mobile.mobile.platform.copy.openAppStore', 'Open App Store'),
        url: APIMES_STUDIO_IOS_APP_STORE_URL
      }
    : {
        ctaLabel: t('auto.components.mobile.mobile.platform.copy.downloadApk', 'Download APK'),
        url: APIMES_STUDIO_MOBILE_DOWNLOAD_URL
      }
}
