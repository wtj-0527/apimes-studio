import { offeredReach, type OfferedReach } from '../../../../src/shared/apimes/p2p/attempt-evidence'
import type { ConnectionLogSink } from '../connection/connection-log-types'

/** Connectivity checks: whether any came in from the computer, and whether it answered ours. */
export type PeerChecks = { heard: boolean; answered: boolean }

let sequence = 0

/** Logs one P2P attempt: how far it got and why it stopped. Categories only, never an address. */
export class PeerAttemptLog {
  private stage: 'page' | 'answer' | 'refused' | 'checks' | 'sign-in' = 'page'
  private phone: OfferedReach | 'unknown' = 'unknown'
  private computer: OfferedReach | 'unknown' = 'unknown'
  private checks: PeerChecks = { heard: false, answered: false }

  constructor(private readonly log?: ConnectionLogSink) {
    this.write('info', 'p2p-started', 'P2P attempt started')
  }

  offered(sdp: string) {
    this.phone = offeredReach(sdp)
    this.stage = 'answer'
  }

  answeredWith(sdp: string | null) {
    this.computer = sdp ? offeredReach(sdp) : 'none'
    this.stage = sdp ? 'checks' : 'refused'
  }

  // Pairs that failed drop out of later looks, so what was seen once stays seen.
  checked({ heard, answered }: PeerChecks) {
    this.checks = {
      heard: this.checks.heard || heard,
      answered: this.checks.answered || answered
    }
  }

  opened() {
    this.stage = 'sign-in'
    this.checks = { heard: true, answered: true }
  }

  connected() {
    this.write('success', 'p2p-connected', 'P2P connection took over', this.reach())
  }

  /** `cancelled`: the app left the screen or another route won, which is no fault of the network. */
  failed(cancelled: boolean) {
    const { heard, answered } = this.checks
    this.write(
      cancelled ? 'info' : 'warn',
      'p2p-failed',
      cancelled ? 'P2P attempt cancelled' : 'P2P attempt failed',
      `stage=${this.stage} ${this.reach()} heard=${yes(heard)} answered=${yes(answered)} cancelled=${yes(cancelled)}`
    )
  }

  private reach() {
    return `phone=${this.phone} computer=${this.computer}`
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

const yes = (value: boolean) => (value ? 'yes' : 'no')

const REACH = '(public|public6|local|none|unknown)'
const YES = '(yes|no)'
const DETAIL = new RegExp(
  `^(stage=(page|answer|refused|checks|sign-in) )?phone=${REACH} computer=${REACH}( heard=${YES} answered=${YES} cancelled=${YES})?$`
)

/** The detail when it is one this log writes, for reports that carry no free text. */
export const peerAttemptDetail = (detail: string | undefined): string =>
  detail && DETAIL.test(detail) ? detail : ''
