// A teammate's speed tests of this computer: filler only, a few at a time, on the link they signed in on
// or a channel of its own. Nothing here reads or starts anything of the owner's.
import { randomBytes } from 'node:crypto'
import {
  PROBE_CHUNK_BYTES,
  PROBE_LIMITS,
  SHARE_FILLER_LENGTH
} from '../../../apimes/desktop-remote/probe-transfer'
import { serveProbe, type ProbeRequest } from '../../../apimes/desktop-remote/speed-probe'
import { loadP2pDiagnosticsPort } from '../../../apimes/p2p/p2p-diagnostics-port'
import { refillingAllowance } from './refilling-allowance'

const RUN_MS = 25_000
const PINGS = 16
const BACKLOG_BYTES = 512 * 1024
const takeRun = refillingAllowance(6, 5 * 60_000)
let filler: string | undefined

type Run = {
  id: string
  relayLeft: number
  offered: boolean
  lifetime: AbortController
  serve: ReturnType<typeof serveProbe>
  timer: ReturnType<typeof setTimeout>
}

// One test at a time on this computer, whoever asks.
let running: Run | undefined

export class ShareSpeedTests {
  private run?: Run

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
    const request: ProbeRequest = JSON.parse(value)
    const { id, offer, large, stop } = request
    if (typeof id !== 'string' || id.length > 64 || !this.link.allowed()) {
      return
    }
    if (stop) {
      return this.run?.id === id ? this.end() : undefined
    }
    const run = this.run?.id === id ? this.run : this.start(id)
    if (!run) {
      return this.link.reply(`${id}:busy`)
    }
    if (offer === undefined) {
      run.relayLeft -= large ? SHARE_FILLER_LENGTH : 1
    }
    if (run.relayLeft < 0 || (offer !== undefined && run.offered)) {
      return this.link.reply(`${id}:busy`)
    }
    run.offered ||= offer !== undefined
    run.serve(request, this.link.reply)
  }

  private start(id: string): Run | undefined {
    this.end()
    if (running || !takeRun(this.link.accountId)) {
      return undefined
    }
    filler ??= randomBytes(PROBE_CHUNK_BYTES).toString('base64')
    const lifetime = new AbortController()
    running = this.run = {
      id,
      relayLeft: PROBE_LIMITS.relay.chunks * SHARE_FILLER_LENGTH + PINGS,
      offered: false,
      lifetime,
      timer: setTimeout(() => this.end(), RUN_MS),
      serve: serveProbe(
        lifetime.signal,
        () => this.link.queued() > BACKLOG_BYTES,
        async (offer, attach) => {
          const port = await loadP2pDiagnosticsPort()
          if (!port?.share || !this.link.permitted()) {
            throw new Error('unavailable')
          }
          return port.share.answer(offer, attach)
        },
        { filler, peerReads: PROBE_LIMITS.peer.chunks + PINGS }
      )
    }
    return this.run
  }

  /** This teammate may no longer be reached without the relay. */
  endPeer(): void {
    if (this.run?.offered) {
      this.end()
    }
  }

  end(): void {
    clearTimeout(this.run?.timer)
    this.run?.lifetime.abort()
    if (running === this.run) {
      running = undefined
    }
    this.run = undefined
  }
}
