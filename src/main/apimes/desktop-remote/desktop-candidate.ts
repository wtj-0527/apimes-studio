import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { exchange, type authenticate, type Socket } from './desktop-authenticate'
import type { DesktopRoute } from '../../../shared/apimes/desktop-remote'

export async function verifyCandidate(
  socket: Socket,
  h: Awaited<ReturnType<typeof authenticate>>,
  signal: AbortSignal,
  current: () => boolean,
  rounds = 3
) {
  for (let i = 0; i < rounds; i++) {
    if (i) {
      await wait(5000, undefined, { signal })
    }
    if (!current() || socket.readyState !== 1 || socket.bufferedAmount > 65536) {
      throw new Error('stale_candidate')
    }
    const id = randomUUID()
    const start = performance.now()
    const response = await exchange(
      socket,
      h.channel.sealText(JSON.stringify({ type: 'check', id }))
    )
    const echo = JSON.parse(h.channel.openText(response) ?? 'null')
    if (echo?.type !== 'checked' || echo.id !== id || performance.now() - start > 2000) {
      throw new Error('candidate_timeout')
    }
  }
}

// The host closes a candidate that is not in use after 30 seconds.
export async function waitForGap(transferring: () => boolean, signal: AbortSignal) {
  for (const end = performance.now() + 12000; transferring() && performance.now() < end;) {
    await wait(20, undefined, { signal })
  }
}

// A drop this soon after moving to the LAN means that it does not hold. It equals the time that a
// newly joined network gets to settle.
const stable = 300000
const longestHold = 960000
export class CandidateCooldown {
  private lanSince?: number
  private lanDrops = 0
  private lanHeldUntil = 0
  /** `silent`: the route before this one stopped answering. */
  use(route: DesktopRoute, silent: boolean) {
    this.reset(route)
    if (route === 'direct') {
      this.lanSince = performance.now()
    } else {
      this.leave(silent)
    }
  }
  // The first early drop costs nothing, because one short interruption is common. After that the
  // LAN waits 2, 4, 8 and then 16 minutes.
  leave(failed: boolean) {
    const now = performance.now()
    if (failed && this.lanSince !== undefined) {
      this.lanDrops = now - this.lanSince < stable ? this.lanDrops + 1 : 0
      const hold = this.lanDrops < 2 ? 0 : 60000 * 2 ** (this.lanDrops - 1)
      this.lanHeldUntil = now + Math.min(longestHold, hold)
    }
    this.lanSince = undefined
  }
  clear() {
    this.failures.clear()
    this.releaseLan()
  }
  releaseLan() {
    this.lanDrops = 0
    this.lanHeldUntil = 0
  }
  private failures = new Map<DesktopRoute, { count: number; until: number }>()
  reset(route: DesktopRoute) {
    this.failures.delete(route)
  }
  fail(route: DesktopRoute) {
    const count = (this.failures.get(route)?.count ?? 0) + 1
    this.failures.set(route, {
      count,
      until: performance.now() + (count < 2 ? 0 : Math.min(120000, 30000 * 2 ** (count - 2)))
    })
  }
  /** `settling`: a LAN that just appeared may start working any moment, so it does not cool down. */
  routes(
    allowed: DesktopRoute[],
    active: DesktopRoute | undefined,
    upgrade: boolean,
    settling = false
  ) {
    const plan =
      active && upgrade
        ? allowed.slice(0, allowed.indexOf(active))
        : allowed.filter((r) => r !== active)
    const now = performance.now()
    const available = plan.filter((r) => {
      if (r === 'direct' && now < this.lanHeldUntil) {
        return false
      }
      return (settling && r === 'direct') || (this.failures.get(r)?.until ?? 0) <= now
    })
    // With no working route, cooling routes go last instead of being skipped until they expire.
    return active ? available : [...available, ...plan.filter((r) => !available.includes(r))]
  }
}
