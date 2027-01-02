import type { ForwarderOp } from './forwarder-protocol.js'

// A forwarder is trusted to carry bytes, not to be well. These hold its work here to what a full
// machine needs when every computer and phone reconnects at once.

const MAX_KEYS = 20_000

/** A bucket per key: `perSecond` on average, `burst` at once. */
export class TokenBuckets {
  private readonly buckets = new Map<string, { left: number; at: number }>()

  constructor(
    private readonly perSecond: number,
    private readonly burst: number,
    private readonly now: () => number
  ) {}

  take(key = ''): boolean {
    const now = this.now()
    const bucket = this.buckets.get(key) ?? { left: this.burst, at: now }
    const left = Math.min(
      this.burst,
      bucket.left + (Math.max(0, now - bucket.at) / 1000) * this.perSecond
    )
    this.buckets.delete(key)
    this.buckets.set(key, { left: left >= 1 ? left - 1 : left, at: now })
    if (this.buckets.size > MAX_KEYS) {
      this.buckets.delete(this.buckets.keys().next().value!)
    }
    return left >= 1
  }
}

const WRITES: ReadonlySet<ForwarderOp> = new Set([
  'recordBasis',
  'recordDirect',
  'install',
  'confirmResume',
  'createInvite',
  'revoke',
  'declareShareDevice'
])
/** They change who may reach a computer. */
const PAIRINGS: ReadonlySet<ForwarderOp> = new Set(['install', 'createInvite', 'revoke'])

const MAX_RUNNING = 256
const MAX_WATCHES = 32

export type ForwarderRefusal = 'busy' | 'rate_limit_exceeded'

export class ForwarderLimits {
  private running = 0
  private watches = 0
  private readonly requests: TokenBuckets
  private readonly computers: TokenBuckets
  private readonly accounts: TokenBuckets
  private readonly pairings: TokenBuckets
  private readonly site: TokenBuckets

  constructor(now: () => number) {
    this.requests = new TokenBuckets(200, 4_000, now)
    this.computers = new TokenBuckets(2, 120, now)
    this.accounts = new TokenBuckets(0.5, 30, now)
    this.pairings = new TokenBuckets(5, 300, now)
    this.site = new TokenBuckets(10, 200, now)
  }

  /** Before the body is read. Heartbeats always pass: without them everyone is taken back. */
  request(name: string): boolean {
    return name === 'heartbeat' || this.requests.take()
  }

  /** A question this relay passes on to APIMes. */
  siteQuestion(): boolean {
    return this.site.take()
  }

  async watch(ask: () => Promise<Response>, busy: () => Response): Promise<Response> {
    if (this.watches >= MAX_WATCHES) {
      return busy()
    }
    this.watches++
    try {
      return await ask()
    } finally {
      this.watches--
    }
  }

  async run<T>(
    op: ForwarderOp,
    input: object,
    work: () => Promise<T>
  ): Promise<{ refused: ForwarderRefusal } | { result: T }> {
    const { userId, relayHostId } = input as { userId?: string; relayHostId?: string }
    if (WRITES.has(op) && !this.computers.take(`${userId}\0${relayHostId}`)) {
      return { refused: 'rate_limit_exceeded' }
    }
    if (PAIRINGS.has(op) && !(this.accounts.take(userId) && this.pairings.take())) {
      return { refused: 'rate_limit_exceeded' }
    }
    if (op !== 'heartbeat' && this.running >= MAX_RUNNING) {
      return { refused: 'busy' }
    }
    this.running++
    try {
      return { result: await work() }
    } finally {
      this.running--
    }
  }
}

const HOP_MAX_JOINING = 15
const HOP_MAX_OPEN = 300

type Phone = { terminate(): void; once(event: 'close', run: () => void): unknown }
/** `carry` once the phone is connected, `leave` when it never was. */
export type HopPlace = { carry(phone: Phone): void; leave(): void }

/** Phones the forwarder carries here share these places, whatever addresses it names for them. */
export class HopPlaces {
  private joining = 0
  private readonly open = new Set<Phone>()
  private readonly attempts: TokenBuckets

  constructor(now: () => number) {
    this.attempts = new TokenBuckets(10, 120, now)
  }

  enter(): HopPlace | null {
    if (
      this.joining >= HOP_MAX_JOINING ||
      this.open.size + this.joining >= HOP_MAX_OPEN ||
      !this.attempts.take()
    ) {
      return null
    }
    this.joining++
    let held = true
    const leave = () => {
      if (held) {
        held = false
        this.joining--
      }
    }
    return {
      leave,
      carry: (phone) => {
        leave()
        this.open.add(phone)
        phone.once('close', () => this.open.delete(phone))
      }
    }
  }

  closeAll(): void {
    this.open.forEach((phone) => phone.terminate())
  }
}
