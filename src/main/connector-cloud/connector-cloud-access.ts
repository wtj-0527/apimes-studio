import { serverNow } from '../network/server-clock'
// APIMes fork layer: the connector's Studio plan gate, for one host's ConnectorCloud.
import {
  connectorAccessOf,
  connectorEntitled,
  type ConnectorAccess
} from '../../shared/bots/connector-access'
import type { ConnectorEntitlement } from './connector-cloud-options'
import type { ConnectorTokenMint } from './connector-transport'
import type { ConnectorCloud } from './connector-cloud'

type CloudFacts = Pick<
  ConnectorCloud,
  'signedInAccount' | 'status' | 'needsSignIn' | 'cloudFeatures'
>

export class ConnectorCloudAccess {
  // User setups running that may start the account's Studio free trial.
  private trialClaims = 0
  // A setup claims the trial and no token has been minted with the claim yet.
  private claimOwed = false

  constructor(
    private readonly entitlement: ConnectorEntitlement | undefined,
    private readonly cloud: CloudFacts,
    // Why the cloud stopped the running client, e.g. `studio_plan_required`.
    private readonly stop: () => string | null
  ) {}

  private capabilities() {
    return this.cloud.signedInAccount() ? (this.entitlement?.capabilities() ?? null) : null
  }

  access(): ConnectorAccess {
    const capabilities = this.capabilities()
    return connectorAccessOf({
      gated: this.entitlement?.gated ?? false,
      override: this.entitlement?.override ?? false,
      status:
        this.cloud.needsSignIn() && this.cloud.signedInAccount()
          ? 'needs-sign-in'
          : this.cloud.status(),
      stop: this.stop(),
      flags: capabilities?.flags ?? null,
      plan: capabilities?.studioPlan ?? null,
      features: this.cloud.cloudFeatures(),
      now: serverNow()
    })
  }

  /** Background work holds the connection only for an account that may use it; a user's setup may still
   *  reach the cloud, e.g. to start the free trial. */
  entitled(): boolean {
    return this.entitlement
      ? connectorEntitled({ ...this.entitlement, flags: this.capabilities()?.flags ?? null })
      : true
  }

  /**
   * Runs a user's own setup (Connect GitHub, a webhook URL): an account that may start the Studio free
   * trial starts it with the token this mints. It holds no token yet: the service refuses it one unclaimed.
   */
  async claimingTrial<T>(run: () => Promise<T>): Promise<T> {
    if (this.access().state !== 'trial-available') {
      return await run()
    }
    this.trialClaims++
    this.claimOwed = true
    try {
      return await run()
    } finally {
      this.trialClaims--
    }
  }

  /** A token minted while a setup claims the trial started it: the account's capabilities are stale. */
  mint(mintFor: (account: string, claimTrial: () => boolean) => ConnectorTokenMint) {
    return (account: string): ConnectorTokenMint => {
      const mint = mintFor(account, () => this.trialClaims > 0)
      const claimed: ConnectorTokenMint = async () => {
        const claiming = this.trialClaims > 0
        const minted = await mint()
        if (claiming && minted.ok) {
          this.claimOwed = false
          this.entitlement?.trialClaimed?.()
        }
        return minted
      }
      // A token cached before the setup began was minted without the claim.
      claimed.stale = () => this.claimOwed && this.trialClaims > 0
      return claimed
    }
  }
}
