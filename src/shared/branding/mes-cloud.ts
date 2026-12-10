// Upstream Orca builds talk to Orca's hosted services (onorca.dev / orca.dev / stablyai GitHub
// releases). Mes must not: those are another product's accounts, relays and update feeds. Each
// entry is the Mes-hosted replacement; null switches the feature off, matching how upstream
// behaves in a build where that service is not configured. Development env overrides
// (APIMES_STUDIO_CLOUD_API_URL, APIMES_STUDIO_PUSH_GATEWAY_URL, ...) keep working for self-hosted testing.
import { MES_PRODUCT_NAME } from './mes-brand'
import { isMesForkActive } from './mes-fork-mode'

export type MesCloudServices = {
  /** Account sign-in (also gates connectors and the mobile relay). Upstream: login.onorca.dev. */
  accountApiBaseUrl: string | null
  accountClientId: string | null
  /** Mobile relay director. Upstream: relay.onorca.dev. */
  relayDirectorUrl: string | null
  /** Phone push gateway. Upstream: push.onorca.dev. */
  pushGatewayUrl: string | null
  /** Bot connectors (Slack, GitHub, Google wake-ups, team bot sharing). Upstream:
   *  connector.orca.dev. Mes: none; the connector would receive the cloud session. */
  connectorUrl: string | null
  /** Bot / skill / artifact sharing. Upstream: share.onorca.dev. */
  artifactsApiUrl: string | null
  /** In-app feedback and crash reports. Upstream: orca.dev/v1/feedback. Mes: APIMes support
   *  tickets of the signed-in account (src/main/mes/feedback/mes-feedback.ts). */
  feedbackUrl: string | null
  /** Release feed for auto-update. Upstream: github.com/stablyai/orca/releases. Mes: the download
   *  site, <feed>/<channel>/latest.json + <feed>/<channel>/<version>/latest*.yml (mes-update-feed.ts). */
  updateFeedUrl: string | null
  /** "What's new" changelog and update nudges. Upstream: orca.dev/whats-new. */
  whatsNewBaseUrl: string | null
}

// The APIMes Studio cloud: the account is the APIMes account (APIMes backend,
// tokenplan/studiocloud), the relay is cloud/apps/relay self-hosted, sharing is APIMes-hosted.
const MES_CLOUD: Readonly<MesCloudServices> = Object.freeze({
  accountApiBaseUrl: 'https://cloud.apimes.com',
  accountClientId: 'apimes-studio',
  relayDirectorUrl: 'https://relay.apimes.com',
  pushGatewayUrl: 'https://push.apimes.com',
  connectorUrl: null,
  artifactsApiUrl: 'https://share.apimes.com',
  feedbackUrl: 'https://cloud.apimes.com/v1/app/feedback',
  updateFeedUrl: 'https://download.apimes.com/desktop',
  whatsNewBaseUrl: null
})

// Only used while upstream's own unit tests run (see mes-fork-mode.ts), so they keep asserting
// upstream behavior unchanged.
const UPSTREAM_CLOUD: Readonly<MesCloudServices> = Object.freeze({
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

export function mesCloud(): Readonly<MesCloudServices> {
  return isMesForkActive() ? MES_CLOUD : UPSTREAM_CLOUD
}

/** Whether this build has a cloud account to sign in to. Mes has none, so its account settings and
 *  sign-in entries are hidden rather than offering a sign-in that cannot succeed. */
export function mesCloudAccountAvailable(): boolean {
  return mesCloud().accountApiBaseUrl !== null
}

/** Whether usage data can be sent. It goes only to Orca's analytics project, whose key Mes release
 *  builds never get, so Mes has no telemetry and hides the Privacy & Telemetry controls. */
export function mesTelemetryAvailable(): boolean {
  return !isMesForkActive()
}

export class MesCloudServiceUnavailableError extends Error {
  constructor(service: string) {
    super(`${service} is not available in this ${MES_PRODUCT_NAME} build.`)
    this.name = 'MesCloudServiceUnavailableError'
  }
}
