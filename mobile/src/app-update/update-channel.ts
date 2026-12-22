import { APIMES_STUDIO_MOBILE_DOWNLOAD_URL } from '../../../src/shared/apimes/apimes-studio-downloads'
import type { Translate } from '../i18n/mobile-i18n'

export const NEW_APP_PLAY_URL = 'https://play.google.com/store/apps/details?id=com.apimes.studio'

export function resolveUpdateChannel(platform: string, play: boolean, isTestFlight: () => boolean) {
  if (platform === 'ios') {
    try {
      if (isTestFlight()) {
        return 'testflight'
      }
    } catch {
      // Older binaries may not expose the install source.
    }
    return 'app-store'
  }
  return platform === 'android' ? (play ? 'google-play' : 'apk') : 'web'
}

export function updateTarget(channel: ReturnType<typeof resolveUpdateChannel>, t: Translate) {
  switch (channel) {
    case 'app-store':
      return {
        label: t('components.protocolBlockScreen.openAppStore', 'Open App Store'),
        url: 'https://apps.apple.com/app/id6845332649'
      }
    case 'testflight':
      return {
        label: t('settings.appUpdateSettingsRows.openTestFlight', 'Open TestFlight'),
        url: 'https://testflight.apple.com/join/YT5NJ7A2'
      }
    case 'google-play':
      return {
        label: t('components.protocolBlockScreen.openGooglePlay', 'Open Google Play'),
        url: NEW_APP_PLAY_URL
      }
    case 'apk':
    case 'web':
      return {
        label: t('apimes.download.openDownloadPage', 'Open the download page'),
        url: APIMES_STUDIO_MOBILE_DOWNLOAD_URL
      }
  }
}
