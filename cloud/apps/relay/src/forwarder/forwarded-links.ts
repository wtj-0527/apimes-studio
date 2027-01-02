import { decodeJwt } from 'jose'
import { z } from 'zod'
import type { RelayConfig } from '../config.js'
import type { RelayRoute } from './relay-route.js'

const Ticket = z.object({
  ticket: z.string().min(1).max(4096),
  desktopRenewV1: z.boolean().optional()
})
const Grants = z.object({
  grants: z
    .array(z.object({ grantId: z.string().min(1).max(128), revision: z.literal(1) }))
    .min(1)
    .max(64),
  desktopRenewV1: z.boolean().optional()
})
// Longer than the forwarder waits, so its own limit decides.
const CONSUME_MS = 5_000
const WATCH_MS = 14_000
// The last report about a link that left may be late.
const REPORTED_AFTER_MS = 15 * 60_000

/**
 * Links between computers on the forwarder. It holds no secret of APIMes, so it asks here about each
 * ticket, and APIMes alone decides. Any failure on the way refuses the link there.
 */
export class ForwardedLinks {
  private readonly users = new Map<string, number>()

  constructor(
    private readonly config: RelayConfig,
    private readonly route: Pick<RelayRoute, 'forwardsLinksOf'>,
    private readonly remember?: (userId: string) => void
  ) {}

  /** Whether the forwarder may report usage of this account's links. */
  carried(userId: string): boolean {
    return this.route.forwardsLinksOf(userId) || this.users.has(userId)
  }

  async consume(body: unknown, signal: AbortSignal): Promise<Response> {
    const question = Ticket.safeParse(body)
    if (!question.success) {
      return Response.json({ error: 'invalid_request' }, { status: 400 })
    }
    const userId = accountOf(question.data.ticket)
    if (!userId || !this.route.forwardsLinksOf(userId)) {
      // Not a refusal of the link: the computer's next ticket names the relay it belongs on.
      return Response.json({ error: 'relay_moved' }, { status: 503 })
    }
    const answer = await this.ask('consume', question.data, signal, CONSUME_MS)
    if (answer.ok) {
      this.remember?.(userId)
      const now = Date.now()
      for (const [user, until] of this.users) {
        if (until <= now) {
          this.users.delete(user)
        }
      }
      this.users.set(userId, now + REPORTED_AFTER_MS)
    }
    return answer
  }

  async watch(body: unknown, signal: AbortSignal): Promise<Response> {
    const question = Grants.safeParse(body)
    return question.success
      ? await this.ask('watch', question.data, signal, WATCH_MS)
      : Response.json({ error: 'invalid_request' }, { status: 400 })
  }

  private async ask(
    action: 'consume' | 'watch',
    body: object,
    signal: AbortSignal,
    limitMs: number
  ): Promise<Response> {
    const api = this.config.accountReport
    if (!api) {
      return Response.json({ error: 'not_configured' }, { status: 503 })
    }
    try {
      const response = await fetch(new URL(`./desktop-${action}`, api.url), {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${api.secret}` },
        body: JSON.stringify(body),
        signal: AbortSignal.any([signal, AbortSignal.timeout(limitMs)])
      })
      const retryAfter = response.headers.get('retry-after')
      return new Response(await response.text(), {
        status: response.status,
        headers: {
          'content-type': 'application/json',
          ...(retryAfter ? { 'retry-after': retryAfter } : {})
        }
      })
    } catch {
      return Response.json({ error: 'site_unavailable' }, { status: 503 })
    }
  }
}

/** Unverified: it only picks whom to ask about. The forwarder and APIMes check the ticket. */
function accountOf(ticket: string): string | undefined {
  try {
    return decodeJwt(ticket).sub
  } catch {
    return undefined
  }
}
