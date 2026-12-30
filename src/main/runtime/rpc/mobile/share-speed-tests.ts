// A teammate's speed tests of this computer: filler only, a few at a time, on the link they signed in on
// or a channel of its own. Nothing here reads or starts anything of the owner's.
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { PROBE_CHUNK_BYTES, PROBE_LIMITS } from '../../../apimes/desktop-remote/probe-transfer'
import { serveProbe } from '../../../apimes/desktop-remote/speed-probe'
import { loadP2pDiagnosticsPort } from '../../../apimes/p2p/p2p-diagnostics-port'
import { refillingAllowance, takeBoth } from './refilling-allowance'

const RUN_MS = 25_000
const PINGS = 16
const ANSWER_CHARS = 65_536
const BACKLOG_BYTES = 512 * 1024
const REFILL_MS = 10 * 60_000
const runs = refillingAllowance(6, REFILL_MS)
const refusals = refillingAllowance(20, 5_000)
// For every teammate together, so more of them can't add up to more.
const allRuns = refillingAllowance(24, REFILL_MS)
const allRefusals = refillingAllowance(80, 1_250)
const requestSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().regex(/^[\w-]{1,64}$/),
    offer: z.string().optional(),
    large: z.boolean().default(false),
    stop: z.boolean().optional()
  })
)
let filler: string | undefined

type Run = {
  id: string
  route?: 'peer' | 'relay'
  left: { chunks: number; pings: number }
  lifetime: AbortController
  serve: ReturnType<typeof serveProbe>
  timer: ReturnType<typeof setTimeout>
}

// One test at a time on this computer, whoever asks.
let running: Run | undefined

export class ShareSpeedTests {
  private run?: Run
  private over?: string

  constructor(
    private readonly link: {
      accountId: string
      allowed: () => boolean
      /** Whether this teammate may be reached without the relay now. */
      permitted: () => boolean
      queued: () => number
      reply: (value: string) => void
    }
  ) {}

  take(value: string): void {
    const request = requestSchema.safeParse(JSON.parse(value))
    if (!request.success) {
      return
    }
    const { id, offer, large, stop } = request.data
    if (!this.link.allowed()) {
      return this.end()
    }
    if (stop) {
      return this.run?.id === id ? this.end() : undefined
    }
    // What was still on its way for a test that is over.
    if (id === this.over) {
      return
    }
    const run = this.run?.id === id ? this.run : this.start(id)
    if (!run || !this.within(run, offer !== undefined, large)) {
      return this.refuse(id)
    }
    run.serve({ id, offer, large }, (answer) => {
      this.link.reply(answer)
      if (answer === `${id}:busy` || answer === `${id}:` || run.left.chunks === 0) {
        this.finish(run)
      }
    })
  }

  /** One route a test: a channel of its own, or so many answers on the relay. */
  private within(run: Run, offers: boolean, large: boolean): boolean {
    if (offers || run.route === 'peer') {
      const first = run.route === undefined
      run.route = 'peer'
      return first
    }
    run.route = 'relay'
    return --run.left[large ? 'chunks' : 'pings'] >= 0
  }

  private refuse(id: string): void {
    this.end()
    this.over = id
    if (takeBoth(refusals, this.link.accountId, allRefusals)) {
      this.link.reply(`${id}:busy`)
    }
  }

  private start(id: string): Run | undefined {
    this.end()
    if (running || !takeBoth(runs, this.link.accountId, allRuns)) {
      return undefined
    }
    filler ??= randomBytes(PROBE_CHUNK_BYTES).toString('base64')
    const lifetime = new AbortController()
    const run: Run = {
      id,
      left: { chunks: PROBE_LIMITS.relay.chunks, pings: PINGS },
      lifetime,
      timer: setTimeout(() => this.finish(run), RUN_MS),
      serve: serveProbe(
        lifetime.signal,
        () => this.link.queued() > BACKLOG_BYTES,
        async (offer, attach) => {
          const port = await loadP2pDiagnosticsPort()
          if (!port?.share || !this.link.permitted()) {
            throw new Error('unavailable')
          }
          const answer = await port.share.answer(offer, attach)
          if (answer.length > ANSWER_CHARS) {
            throw new Error('too long')
          }
          return answer
        },
        {
          filler,
          reads: PROBE_LIMITS.peer.chunks,
          pings: PINGS,
          ended: () => this.finish(run)
        }
      )
    }
    running = this.run = run
    return run
  }

  /** This teammate may no longer be reached without the relay. */
  endPeer(): void {
    if (this.run?.route === 'peer') {
      this.end()
    }
  }

  end(): void {
    if (this.run) {
      this.finish(this.run)
    }
  }

  /** Frees the one place; a late word about an earlier test leaves the current one alone. */
  private finish(run: Run): void {
    if (this.run !== run) {
      return
    }
    this.run = undefined
    this.over = run.id
    if (running === run) {
      running = undefined
    }
    clearTimeout(run.timer)
    run.lifetime.abort()
  }
}
