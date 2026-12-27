// Upstream Orca builds talk to Orca's hosted services (onorca.dev / orca.dev / stablyai GitHub
// releases). APIMes must not: those are another product's accounts, relays and update feeds. Each
// entry is the APIMes-hosted replacement; null switches the feature off, matching how upstream
// behaves in a build where that service is not configured. Development env overrides
// (APIMES_STUDIO_CLOUD_API_URL, APIMES_STUDIO_PUSH_GATEWAY_URL, ...) keep working for self-hosted testing.
import { APIMES_PRODUCT_NAME } from './apimes-brand'
import { isApimesForkActive } from './apimes-fork-mode'

export type ApimesCloudServices = {
  /** Account sign-in (also gates connectors and the mobile relay). Upstream: login.onorca.dev. */
  accountApiBaseUrl: string | null
  accountClientId: string | null
  /** Mobile relay director. Upstream: relay.onorca.dev. */
  relayDirectorUrl: string | null
  /** Phone push gateway. Upstream: push.onorca.dev. */
  pushGatewayUrl: string | null
  /** Bot connectors (Slack, GitHub, Google wake-ups, team bot sharing). Upstream:
   *  connector.orca.dev. APIMes: its own connector (GitHub event wakes and webhooks), only an address:
   *  the account's `connector.use` decides whether it connects (connector-access.ts). */
  connectorUrl: string | null
  /** Bot / skill / artifact sharing. Upstream: share.onorca.dev. */
  artifactsApiUrl: string | null
  /** In-app feedback and crash reports. Upstream: orca.dev/v1/feedback. APIMes: APIMes support
   *  tickets of the signed-in account (src/main/apimes/feedback/apimes-feedback.ts). */
  feedbackUrl: string | null
  /** Release feed for auto-update. Upstream: github.com/stablyai/orca/releases. APIMes: the download
   *  site, <feed>/<channel>/latest.json + <feed>/<channel>/<version>/latest*.yml (apimes-update-feed.ts). */
  updateFeedUrl: string | null
  /** "What's new" changelog and update nudges. Upstream: orca.dev/whats-new. */
  whatsNewBaseUrl: string | null
}

// The APIMes Studio cloud: the account is the APIMes account (APIMes backend,
// tokenplan/studiocloud), the relay is cloud/apps/relay self-hosted, sharing is APIMes-hosted.
const APIMES_CLOUD: Readonly<ApimesCloudServices> = Object.freeze({
  accountApiBaseUrl: 'https://cloud.apimes.com',
  accountClientId: 'apimes-studio',
  relayDirectorUrl: 'https://relay.apimes.com',
  pushGatewayUrl: 'https://push.apimes.com',
  connectorUrl: 'https://connector.apimes.com',
  artifactsApiUrl: 'https://share.apimes.com',
  feedbackUrl: 'https://cloud.apimes.com/v1/app/feedback',
  updateFeedUrl: 'https://download.apimes.com/desktop',
  whatsNewBaseUrl: null
})

// Only used while upstream's own unit tests run (see apimes-fork-mode.ts), so they keep asserting
// upstream behavior unchanged.
const UPSTREAM_CLOUD: Readonly<ApimesCloudServices> = Object.freeze({
  accountApiBaseUrl: 'https://login.onorca.dev',
  accountClientId: 'orca-desktop',
  relayDirectorUrl: 'https://relay.onorca.dev',
  pushGatewayUrl: 'https://push.onorca.dev',
  connectorUrl: 'https://connector.orca.dev',
  artifactsApiUrl: 'https://share.onorca.dev',
  feedbackUrl: 'https://orca.dev/v1/feedback',
  updateFeedUrl: 'https://github.com/stablyai/orca/releases/latest/download',
  whatsNewBaseUrl: 'https://orca.dev/whats-new'
})

// The bucket APIMes sharing signs downloads from (apimes `studioshare`, APIMES_STUDIO_SHARE_R2_*). To move
// it, add the new origin here and ship desktops before the server switches; drop the old one afterwards.
const APIMES_SHARE_STORAGE_ORIGINS = [
  'https://apimes-studio-share.42575acb5ba52cb3995fd7b09a9d3332.r2.cloudflarestorage.com'
] as const
const UPSTREAM_SHARE_STORAGE_ORIGINS = ['https://storage.googleapis.com'] as const

/** The exact origins a shared bot or skill package may be downloaded from. */
export function shareStorageOrigins(): readonly string[] {
  return isApimesForkActive() ? APIMES_SHARE_STORAGE_ORIGINS : UPSTREAM_SHARE_STORAGE_ORIGINS
}

export function apimesCloud(): Readonly<ApimesCloudServices> {
  return isApimesForkActive() ? APIMES_CLOUD : UPSTREAM_CLOUD
}

/** Whether this build has a cloud account to sign in to. APIMes has none, so its account settings and
 *  sign-in entries are hidden rather than offering a sign-in that cannot succeed. */
export function apimesCloudAccountAvailable(): boolean {
  return apimesCloud().accountApiBaseUrl !== null
}

/** Whether usage data can be sent. It goes only to Orca's analytics project, whose key APIMes release
 *  builds never get, so APIMes has no telemetry and hides the Privacy & Telemetry controls. */
export function apimesTelemetryAvailable(): boolean {
  return !isApimesForkActive()
}

export class ApimesCloudServiceUnavailableError extends Error {
  constructor(service: string) {
    super(`${service} is not available in this ${APIMES_PRODUCT_NAME} build.`)
    this.name = 'ApimesCloudServiceUnavailableError'
  }
}
