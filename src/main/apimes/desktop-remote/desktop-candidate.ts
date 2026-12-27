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

export class CandidateCooldown {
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
    const available = plan.filter(
      (r) => (settling && r === 'direct') || (this.failures.get(r)?.until ?? 0) <= performance.now()
    )
    // With no working route, cooling routes go last instead of being skipped until they expire.
    return active ? available : [...available, ...plan.filter((r) => !available.includes(r))]
  }
}
