// Upstream Orca builds talk to Orca's hosted services (onorca.dev / orca.dev / stablyai GitHub
// releases). Mes must not: those are another product's accounts, relays and update feeds. Each
// entry is the Mes-hosted replacement; null switches the feature off, matching how upstream
// behaves in a build where that service is not configured. Development env overrides
// (ORCA_CLOUD_API_URL, ORCA_PUSH_GATEWAY_URL, ...) keep working for self-hosted testing.

export type MesCloudServices = {
  /** Account sign-in (also gates connectors and the mobile relay). Upstream: login.onorca.dev. */
  accountApiBaseUrl: string | null
  accountClientId: string | null
  /** Mobile relay director. Upstream: relay.onorca.dev. */
  relayDirectorUrl: string | null
  /** Phone push gateway. Upstream: push.onorca.dev. */
  pushGatewayUrl: string | null
  /** Bot / skill / artifact sharing. Upstream: share.onorca.dev. */
  artifactsApiUrl: string | null
  /** In-app feedback and crash reports. Upstream: orca.dev/v1/feedback. */
  feedbackUrl: string | null
  /** Release feed for auto-update. Upstream: github.com/stablyai/orca/releases. */
  updateFeedUrl: string | null
  /** "What's new" changelog and update nudges. Upstream: orca.dev/whats-new. */
  whatsNewBaseUrl: string | null
}

export const MES_CLOUD: Readonly<MesCloudServices> = Object.freeze({
  accountApiBaseUrl: null,
  accountClientId: null,
  relayDirectorUrl: null,
  pushGatewayUrl: null,
  artifactsApiUrl: null,
  feedbackUrl: null,
  updateFeedUrl: null,
  whatsNewBaseUrl: null
})

export class MesCloudServiceUnavailableError extends Error {
  constructor(service: string) {
    super(`${service} is not available in this Mes build.`)
    this.name = 'MesCloudServiceUnavailableError'
  }
}
