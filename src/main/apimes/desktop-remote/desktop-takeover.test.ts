import { it, expect, vi, afterEach } from 'vitest'
import { DesktopRecovery } from './desktop-recovery'
class Recovery extends DesktopRecovery {
  live = () => this.authorized && !this.signal.aborted
  close = () => {
    this.lifetime.abort()
    this.negotiate()
  }
  protected disconnected() {
    this.close()
  }
  constructor() {
    super('host')
    this.arm(30000)
  }
}
afterEach(() => vi.useRealTimers())
it.each(['revoked', 'rejected', 'accepted'])(
  'isolates an in-flight replacement when the former session is %s',
  async (outcome) => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
    const control = new Recovery()
    const gate = Promise.withResolvers<void>()
    const prior = Promise.withResolvers<void>()
    let retired = 0
    const retire = () => {
      retired++
    }
    control.negotiate(
      {
        enabled: () => true,
        async request(action, body, operationId) {
          const old = 'sessionId' in body && body.sessionId === 'old'
          if (action === 'watch') {
            if (old) {
              await prior.promise
              throw new Error('revoked')
            }
            return { serverNow: 0, changed: false }
          }
          if (!old) {
            await gate.promise
            if (outcome === 'rejected') {
              throw new Error('authorization_denied')
            }
          }
          return {
            ...body,
            operationId,
            serverNow: 0,
            side: 'host',
            expiresAt: 30000,
            offlineUntil: 300000,
            planExpiresAt: 900000
          }
        }
      },
      'grant',
      'old'
    )
    control.connected('direct')
    await control.approved
    const replacement = control.replace('fresh', retire, control.signal)
    expect(await control.replace('other', retire, control.signal)).toBe(false)
    expect(retired).toBe(0)
    if (outcome === 'revoked') {
      prior.resolve()
      await vi.advanceTimersByTimeAsync(1)
      expect(retired).toBe(1)
      expect(control.online).toBe(false)
    }
    gate.resolve()
    expect(await replacement).toBe(outcome !== 'rejected')
    expect(control.online).toBe(true)
    expect(retired).toBe(outcome === 'rejected' ? 0 : 1)
    if (outcome === 'accepted') {
      prior.resolve()
      await vi.advanceTimersByTimeAsync(1)
      expect(control.online).toBe(true)
    }
    control.close()
  }
)
it.each([true, false])(
  'only an explicit capability shutdown can fall back to a live lease (%s)',
  async (disabled) => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
    const control = new Recovery()
    control['authenticated'] = true
    let enabled = true
    control.negotiate(
      {
        enabled: () => enabled,
        disabled: () => disabled,
        async request(action, body, operationId) {
          if (action === 'watch') {
            return { changed: false, serverNow: 0 }
          }
          return {
            ...body,
            operationId,
            serverNow: 0,
            side: 'host',
            expiresAt: 30000,
            offlineUntil: 300000,
            planExpiresAt: 900000
          }
        }
      },
      'grant',
      'old'
    )
    control.connected('direct')
    await control.approved
    enabled = false
    await vi.advanceTimersByTimeAsync(251)
    expect(control.independent).toBe(false)
    expect(control.live()).toBe(disabled)
    await vi.advanceTimersByTimeAsync(30000)
    expect(control.live()).toBe(false)
  }
)
