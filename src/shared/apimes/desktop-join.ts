import type { DesktopCommand, DesktopView } from './desktop-remote'

export class DesktopJoin {
  private active?: AbortController
  private saved?: { id: string; claimId?: string }

  /** `environmentId` re-pairs that saved computer instead of adding one. */
  constructor(private environmentId?: string) {}

  cancel() {
    this.active?.abort()
    this.active = undefined
    this.saved = undefined
  }

  async submit(
    code: string,
    request: (command: DesktopCommand) => Promise<DesktopView>,
    connect: (id: string, signal: AbortSignal) => Promise<boolean>,
    done: (error?: string) => void
  ) {
    if (this.active || !code) {
      return
    }
    const attempt = new AbortController()
    this.active = attempt
    const { signal } = attempt
    let claimId = this.saved?.claimId
    let kept = !!this.saved
    const finish = async () => {
      if (!claimId) {
        return
      }
      const id = claimId
      claimId = undefined
      const result = await request({ action: kept ? 'finishFirst' : 'revoke', id })
      if (result.restored) {
        this.saved = undefined
      }
      return result
    }
    signal.addEventListener('abort', finish, { once: true })
    let error: string | undefined
    try {
      if (!this.saved) {
        let r = await request({ action: 'claim', code, environmentId: this.environmentId })
        while (!signal.aborted && !r.error && r.state === 'pending' && r.claim) {
          claimId = r.claim.id
          await new Promise((resolve) => setTimeout(resolve, 1500))
          if (signal.aborted) {
            return
          }
          const id = claimId
          claimId = undefined
          r = await request({ action: 'status', id })
          if (r.error && !r.claim) {
            await request({ action: 'revoke', id })
          }
        }
        claimId = r.claim?.id
        // Revoking a re-pair would remove a computer the user already had.
        kept = !!r.repaired
        if (signal.aborted) {
          if (claimId) {
            await finish()
          }
          return
        }
        if (!r.environmentId) {
          error = r.error ?? r.state ?? 'network'
          return
        }
        this.saved = { id: r.environmentId, claimId }
        kept = true
      }
      const ok = await connect(this.saved.id, signal)
      const result = await finish()
      if (!ok || result?.restored) {
        error = result?.error ?? 'peer_offline'
      }
    } catch {
      error = 'network'
    } finally {
      await finish()
      if (this.active === attempt) {
        this.active = undefined
        done(error)
      }
    }
  }
}
