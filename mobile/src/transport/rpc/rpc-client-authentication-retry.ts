import { redactSocketEndpoint } from '../../diagnostics/connection/socket-event-debug'

const AUTH_RETRY_BUDGET = 3
// Pending requests reject with this once the host refuses the credential.
export const AUTH_REJECTED = 'Unauthorized — pairing may be revoked'

type AuthenticationRetryOptions = {
  endpoint: string
  stopLiveness: () => void
  emitWarning: (message: string, detail: string) => void
  retry: (reason: string) => void
  /** `sealed`: every refusal counted came through the encrypted channel. */
  latchFailure: (reason: string, sealed: boolean) => void
}

export class RpcClientAuthenticationRetry {
  private rejectionCount = 0
  private sealedCount = 0

  constructor(private readonly options: AuthenticationRetryOptions) {}

  accepted(): void {
    this.rejectionCount = this.sealedCount = 0
  }

  reject(
    reason: string,
    {
      preserveRecovery = false,
      sealed = false
    }: { preserveRecovery?: boolean; sealed?: boolean } = {}
  ): void {
    this.options.stopLiveness()
    this.rejectionCount++
    this.sealedCount += sealed ? 1 : 0
    if (this.rejectionCount < AUTH_RETRY_BUDGET) {
      console.log('[net] auth rejected — retrying handshake', {
        attempt: this.rejectionCount,
        budget: AUTH_RETRY_BUDGET,
        endpoint: redactSocketEndpoint(this.options.endpoint)
      })
      this.options.emitWarning(
        'Authentication rejected',
        `Retrying (${this.rejectionCount}/${AUTH_RETRY_BUDGET})`
      )
      if (!preserveRecovery) {
        this.options.retry(reason)
      }
      return
    }
    console.log('[net] auth rejected — budget exhausted, latching auth-failed', {
      attempt: this.rejectionCount,
      endpoint: redactSocketEndpoint(this.options.endpoint)
    })
    this.options.latchFailure(reason, this.sealedCount === this.rejectionCount)
  }
}
