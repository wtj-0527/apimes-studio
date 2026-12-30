import { offeredReach, type OfferedReach } from '../../../../src/shared/apimes/p2p/attempt-evidence'
import { isRpcDeliveryUnknown } from '../../transport/rpc/rpc-delivery-ambiguity'
import type { ConnectionLogSink } from '../connection/connection-log-types'

/** Connectivity checks: whether any came in from the computer, and whether it answered ours. */
export type PeerChecks = { heard: boolean; answered: boolean }

type Stage =
  | 'page'
  | 'answer'
  | 'answer-timeout'
  | 'answer-lost'
  | 'answer-error'
  | 'refused'
  | 'apply'
  | 'checks'
  | 'sign-in'
  | 'takeover'

const SLOW_REPLY_MS = 10_000

let sequence = 0

/** Logs one P2P attempt: how far it got and why it stopped. Categories only, never an address. */
export class PeerAttemptLog {
  private stage: Stage = 'page'
  private phone: OfferedReach | 'unknown' = 'unknown'
  private computer: OfferedReach | 'unknown' = 'unknown'
  private reply: 'none' | 'quick' | 'slow' = 'none'
  private offeredAt = 0
  // Unknown until the page reports: a page the system paused says nothing about the network.
  private checks: PeerChecks | null = null

  constructor(private readonly log?: ConnectionLogSink) {
    this.write('info', 'p2p-started', 'P2P attempt started')
  }

  offered(sdp: string) {
    this.phone = offeredReach(sdp)
    this.stage = 'answer'
    this.offeredAt = performance.now()
  }

  answeredWith(sdp: string | null) {
    this.reply = performance.now() - this.offeredAt > SLOW_REPLY_MS ? 'slow' : 'quick'
    this.computer = sdp ? offeredReach(sdp) : 'none'
    this.stage = sdp ? 'apply' : 'refused'
  }

  /** The request for an answer failed: no reply in time, a link that went away, or a refusal. */
  unanswered(error: unknown) {
    const message = error instanceof Error ? error.message : ''
    this.stage = /timed out/i.test(message)
      ? 'answer-timeout'
      : isRpcDeliveryUnknown(error) || LINK_GONE.test(message)
        ? 'answer-lost'
        : 'answer-error'
  }

  /** The page took the answer, so checks run from here. */
  applied() {
    if (this.stage === 'apply') {
      this.stage = 'checks'
    }
  }

  // Pairs that failed drop out of later looks, so what was seen once stays seen.
  checked({ heard, answered }: PeerChecks) {
    this.checks = {
      heard: this.checks?.heard || heard,
      answered: this.checks?.answered || answered
    }
  }

  opened() {
    this.stage = 'sign-in'
    this.checks = { heard: true, answered: true }
  }

  /** Signed in; from here only calls still running on the old link hold the move back. */
  signedIn() {
    this.stage = 'takeover'
  }

  connected() {
    this.write('success', 'p2p-connected', 'P2P connection took over', this.reach())
  }

  /** `cancelled`: the app left the screen or another route won, which is no fault of the network. */
  failed(cancelled: boolean) {
    this.write(
      cancelled ? 'info' : 'warn',
      'p2p-failed',
      cancelled ? 'P2P attempt cancelled' : 'P2P attempt failed',
      `stage=${this.stage} ${this.reach()} heard=${yes(this.checks?.heard)} answered=${yes(this.checks?.answered)} cancelled=${yes(cancelled)}`
    )
  }

  private reach() {
    return `phone=${this.phone} computer=${this.computer} reply=${this.reply}`
  }

  private write(
    level: 'info' | 'success' | 'warn',
    code: 'p2p-started' | 'p2p-connected' | 'p2p-failed',
    message: string,
    detail?: string
  ) {
    const ts = Date.now()
    this.log?.({ id: `p2p-${++sequence}-${ts}`, ts, level, code, path: 'p2p', message, detail })
  }
}

// What the phone's own transport says when the link is gone before the request is written.
const LINK_GONE =
  /^(Not connected|Connection interrupted|Client closed)|connection (changed|closed)/i

const yes = (value: boolean | undefined) => (value === undefined ? 'unknown' : value ? 'yes' : 'no')

const REACH = '(public|public6|local|none|unknown)'
const YES = '(yes|no|unknown)'
const DETAIL = new RegExp(
  `^(stage=(page|answer|answer-timeout|answer-lost|answer-error|refused|apply|checks|sign-in|takeover) )?phone=${REACH} computer=${REACH} reply=(none|quick|slow)( heard=${YES} answered=${YES} cancelled=${YES})?$`
)

/** The detail when it is one this log writes, for reports that carry no free text. */
export const peerAttemptDetail = (detail: string | undefined): string =>
  detail && DETAIL.test(detail) ? detail : ''
