import type { DesktopCommand, DesktopView } from './desktop-remote'

export class DesktopJoin {
  private active?: AbortController
  private saved?: { id: string; claimId?: string }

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
    const finish = () => {
      if (!claimId) {
        return
      }
      const id = claimId
      claimId = undefined
      return request({ action: this.saved ? 'finishFirst' : 'revoke', id })
    }
    signal.addEventListener('abort', finish, { once: true })
    let error: string | undefined
    try {
      if (!this.saved) {
        let r = await request({ action: 'claim', code })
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
      }
      const ok = await connect(this.saved.id, signal)
      const result = await finish()
      if (!ok) {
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
