// APIMes fork layer: APIMes Studio's installers are served from its own download site (Cloudflare R2
// bucket apimes-studio-downloads behind download.apimes.com), so user-facing links never depend on
// the source repository's GitHub releases or its visibility. The site has no page of its own: the
// APIMes home page (www.apimes.com) reads its manifests and links the installers directly, and the
// site root redirects there for links older builds still show.
//
// Layout written by .github/workflows/apimes-release.yml and mobile-android-release.yml
// (config/scripts/release/apimes/publish-download-site.sh):
//   /desktop/<channel>/latest.json       newest desktop build; channel = stable | nightly
//   /desktop/<channel>/<version>/<file>  installers and SHA256SUMS.txt
//   /android/latest.json                 newest APK (AndroidLatestManifest)
//   /android/<version>/<file>            the APK and its .sha256

import { isApimesForkActive } from '../branding/apimes-fork-mode'

export const APIMES_STUDIO_DOWNLOAD_ORIGIN = 'https://download.apimes.com'

/** The APIMes home page, whose download section links every installer. */
const APIMES_HOME_ORIGINS = new Set(['https://www.apimes.com', 'https://apimes.com'])
const APIMES_HOME_DOWNLOAD_HASHES = new Set(['#download', '#mobile', '#android-install'])

/** The home page's download section: desktop installers for every system and the Android APK. */
export const APIMES_STUDIO_DOWNLOAD_PAGE_URL = 'https://www.apimes.com/#download'

export const APIMES_STUDIO_IOS_APP_STORE_URL = 'https://apps.apple.com/app/apimes/id6845332649'

/** The home page links the latest APK from the Android manifest. */
export const APIMES_STUDIO_MOBILE_DOWNLOAD_URL = 'https://www.apimes.com/#mobile'

/** The home page's Android install steps (allowing unknown apps, later updates in the app). */
export const APIMES_STUDIO_ANDROID_INSTALL_GUIDE_URL = 'https://www.apimes.com/#android-install'

/** Manifest of the newest Android APK. */
export const APIMES_STUDIO_ANDROID_LATEST_URL = `${APIMES_STUDIO_DOWNLOAD_ORIGIN}/android/latest.json`

/** Whether a URL is a download link (not a pairing code): the home page's download section, or the
 * download site older desktops showed. */
export function isApimesStudioDownloadUrl(url: URL): boolean {
  return (
    url.href === APIMES_STUDIO_IOS_APP_STORE_URL ||
    url.origin === APIMES_STUDIO_DOWNLOAD_ORIGIN ||
    (APIMES_HOME_ORIGINS.has(url.origin) && APIMES_HOME_DOWNLOAD_HASHES.has(url.hash))
  )
}

// APIMes Studio's own pages for the apps' About and Settings, in place of Orca's (orca.dev, stablyai/orca).
export const APIMES_STUDIO_WEBSITE_URL = 'https://www.apimes.com/'
/** APIMes community channels (X and Telegram), shown on the About pages. */
export const APIMES_X_URL = 'https://x.com/apimesunion'
export const APIMES_TELEGRAM_URL = 'https://t.me/+wlPifeV52R00MTVl'
/** The privacy policy APIMes publishes among its legal documents (settings login_agreement_documents). */
export const APIMES_STUDIO_PRIVACY_URL = 'https://www.apimes.com/legal/privacy'
/** APIMes support tickets (sign-in required); in-app feedback lands there as category "studio".
 *  The feedback entries open the new-ticket dialog on that category (APIMes #879; signing in
 *  keeps the query). */
export const APIMES_TICKETS_URL = 'https://www.apimes.com/tickets?new=1&category=studio'
/** The public feedback repository: feature requests, public bugs and questions, answered by the
 *  support bot once a person approves each reply. Paid, account and log-bearing issues stay tickets. */
export const APIMES_FEEDBACK_REPO_URL =
  'https://github.com/wtj-0527/apimes-studio-feedback/issues/new/choose'

export type ApimesUpdateChannel = 'stable' | 'nightly'

/** Nightly builds (0.0.0-nightly.N) follow the nightly channel; versioned builds follow stable. */
export function apimesUpdateChannel(version: string): ApimesUpdateChannel {
  return /-nightly\./.test(version) ? 'nightly' : 'stable'
}

/** Desktop release notes on the APIMes site, one section per stable version (#v<version>). */
export const APIMES_STUDIO_RELEASE_NOTES_URL = 'https://www.apimes.com/studio/changelog'

/** The notes for a stable version; nightly and unknown versions open the whole page. */
export function apimesStudioReleaseNotesUrl(version: string | null): string {
  const stable = version?.replace(/^v/, '').match(/^\d+\.\d+\.\d+$/)
  return stable
    ? `${APIMES_STUDIO_RELEASE_NOTES_URL}#v${stable[0]}`
    : APIMES_STUDIO_RELEASE_NOTES_URL
}

/** Where an update card's manual-download button goes: upstream opens the GitHub release, which
 *  holds the installers; APIMes Studio's release notes page has none, so the home page's download
 *  section (every installer, newest build) is the target. Release-notes links stay as they are. */
export function apimesManualDownloadUrl(releaseUrl: string): string {
  return isApimesForkActive() ? APIMES_STUDIO_DOWNLOAD_PAGE_URL : releaseUrl
}
