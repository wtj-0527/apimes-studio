// This computer, for phones signed in to the same Orca account: it registers with Orca Cloud, and
// answers a phone that asks to open it with a pairing code only that phone can read.
import * as z from 'zod'
import {
  computerOpenPath,
  ComputerRegisterSchema,
  THIS_COMPUTER_PATH,
  type ComputerDetails,
  type ComputerOpenAnswer,
  type ComputerRegisterRequest,
  type PendingComputerAsk,
  type PendingComputerOpen
} from '#shared/connector-computer-contract'
import { APIMES_STUDIO_CLOUD_TEAM_POLICY_FLAGS } from '#shared/orca-profiles/orca-cloud-team-policy'
import type { ConnectorCloud } from '../connector-cloud/connector-cloud'
import type { ConnectorFailure } from '../connector-cloud/connector-cloud-request'
import type { InviteWakeEvent } from '../connector-cloud/connector-invite-wake'
import type { ConnectorRuntimeKind } from '../connector-cloud/connector-machine'
import { readableName } from '../connector-cloud/connector-places'
import { connectorRetryDelayMs } from '../connector-cloud/connector-outbox'
import {
  isTeamFeatureBlocked,
  onTeamCapabilitiesInvalidated,
  getActiveCloudCapabilities
} from '../orca-profiles/cloud-auth/active-team-capabilities'
import { isBackgroundRefreshSuspended, onSystemResume } from '../power/system-power-lifecycle'
import type { MobilePairingOffer } from '../runtime/rpc/server/runtime-rpc-pairing-types'
import type { AccountPhone } from '../runtime/rpc/server/pairing/device-entry'
import type { SignedInPhones } from './signed-in-phones'
import type { TeammatePhones } from './teammate-phones'
import { phoneOpenRefusal } from './phone-open-refusal'
import { makePhoneCode, type MadeCode } from './phone-code'
import type { PhonePass, PhonePassVerifier } from './phone-pass-verifier'
import { phoneSignInOn } from './phone-sign-in-switch'
import type { PhoneOpenRefusal } from '#shared/apimes/phone-confirm'
import type { AccountPhonesStore } from './account-phones-store'
import { PhoneApprovals } from './phone-approvals'

// Between registers, unless the wake offer names its own; a phone is let in only within ten minutes of one.
const REGISTER_INTERVAL_MS = 4 * 60_000
// The shared retry wait doubles from a second; six doublings in, it starts near a minute.
const RETRY_DOUBLINGS = 6
const RETRY_MAX_MS = 10 * 60_000
// An answer that didn't reach the cloud goes again while its request lives (two minutes).
const ANSWER_RETRY_MS = 10_000
// Another computer waits while this one makes a code, so a busy moment is short.
const COMPUTER_RETRY_MS = 2_000
// A reopened wake socket may have missed an ask; reconnect waves reopen thousands together.
const REOPENED_SPREAD_MS = 30_000
// A phone that may have got a code whose reply was lost has this long past its request to use it.
const UNKNOWN_CODE_GRACE_MS = 60_000

export type PhoneAccountAccessDeps = {
  cloud: Pick<ConnectorCloud, 'signedInAccount' | 'invites'>
  kind: ConnectorRuntimeKind
  /** Null until this computer has its pairing key. */
  computer: () => Pick<ComputerRegisterRequest, 'name' | 'platform' | 'publicKey'> | null
  /** What the account's other computers know this one by. */
  details?: () => Promise<ComputerDetails>
  /** Answers another computer of the account; 'later' to be asked again soon, null for no answer. */
  answerComputer?: (ask: PendingComputerAsk) => Promise<ComputerOpenAnswer | 'later' | null>
  onComputerReady: (listener: () => void) => () => void
  /** The sign-in service knows this computer's key, or could not be told now. Never rejects. */
  keyTold: () => Promise<unknown>
  passes: Pick<PhonePassVerifier, 'verify'>
  mintCode: (
    deviceName: string | undefined,
    pass: PhonePass
  ) => Promise<MobilePairingOffer | undefined>
  discardCode: (deviceId: string) => void
  /** Cuts off every phone opened by sign-in, until each shows its pass again. */
  endPhones: () => void
  phones: SignedInPhones
  /** The phones a person allowed here. */
  approved: Pick<AccountPhonesStore, 'isApproved' | 'approve'>
  teammates: TeammatePhones
  /** The account this computer is linked to, its session loaded or not; null once signed out. */
  linkedAccount: () => string | null
  random?: () => number
}

const relayBlocked = () => isTeamFeatureBlocked(APIMES_STUDIO_CLOUD_TEAM_POLICY_FLAGS.mobileRelay)

export class PhoneAccountAccess {
  private timer: ReturnType<typeof setTimeout> | null = null
  private dueAt = 0
  private running = false
  // Asked for while one ran: that answer may be older than what asked.
  private again = false
  private failures = 0
  // The account and company rule being served; null while off or signed out.
  private serving: string | null = null
  // Codes made, by request, until the cloud stops listing it: a lost answer goes again unchanged, and
  // a code no phone got is discarded.
  private readonly codes = new Map<string, MadeCode>()
  private stops: (() => void)[] = []

  readonly approvals: PhoneApprovals

  constructor(private readonly deps: PhoneAccountAccessDeps) {
    this.approvals = new PhoneApprovals(deps.approved, () => this.schedule(0))
  }

  get phones(): SignedInPhones {
    return this.deps.phones
  }

  get teammates(): TeammatePhones {
    return this.deps.teammates
  }

  /** Registers again now, as what the account knows about this computer changed. */
  readonly detailsChanged = (): void => this.schedule(0)

  start(): void {
    if (this.deps.kind !== 'desktop' || this.stops.length > 0) {
      return
    }
    this.stops = [
      onTeamCapabilitiesInvalidated(() => this.changed()),
      this.deps.onComputerReady(() => this.schedule(0)),
      this.deps.cloud.invites.listen((event) => this.woke(event)),
      onSystemResume(() => {
        this.failures = 0
        this.schedule(0)
      })
    ]
    this.changed()
  }

  stop(): void {
    this.stops.splice(0).forEach((stop) => stop())
    this.serve(null)
  }

  private changed(): void {
    this.deps.phones.keepOnly(this.deps.linkedAccount())
    const signedIn = this.deps.cloud.signedInAccount()
    // Until the session has loaded, the cloud's switch reads as off without being so.
    const cloudOff = getActiveCloudCapabilities() !== undefined && !phoneSignInOn()
    if (signedIn && cloudOff) {
      this.deps.phones.forgetAllowed()
    }
    const account = phoneSignInOn() ? signedIn : null
    this.serve(account && JSON.stringify([account, relayBlocked()]))
  }

  private serve(next: string | null): void {
    if (next === this.serving) {
      return
    }
    if (this.serving !== null) {
      this.deps.endPhones()
    }
    this.serving = next
    for (const code of this.codes.values()) {
      this.discardUnused(code)
    }
    this.codes.clear()
    this.approvals.keepOnly(new Set())
    this.failures = 0
    this.clearTimer()
    if (next === null) {
      this.deps.cloud.invites.releaseComputers()
    } else {
      this.schedule(0)
    }
  }

  private woke(event: InviteWakeEvent): void {
    // After sleep the first try can beat the network, so a reopened socket excuses one failure. Past
    // that an outage waits its turn, however often the socket comes back.
    if (event === 'opened' && this.failures <= 1) {
      this.schedule((this.deps.random ?? Math.random)() * REOPENED_SPREAD_MS)
    } else if (event === 'shares-changed' && this.failures === 0) {
      this.schedule(0)
    }
  }

  private clearTimer(): void {
    clearTimeout(this.timer ?? undefined)
    this.timer = null
  }

  /** Registers in `delayMs`, or sooner if already due sooner. */
  private schedule(delayMs: number): void {
    if (this.serving === null) {
      return
    }
    if (this.running) {
      this.again = true
      return
    }
    // Not the wall clock, which steps. After sleep even this one can disagree with the timer, so now
    // always means now.
    const dueAt = performance.now() + delayMs
    if (this.timer && delayMs > 0 && this.dueAt <= dueAt) {
      return
    }
    this.clearTimer()
    this.dueAt = dueAt
    this.timer = setTimeout(() => void this.run(), delayMs)
    this.timer.unref?.()
  }

  private async run(): Promise<void> {
    this.timer = null
    // Waking schedules the next one.
    if (isBackgroundRefreshSuspended()) {
      return
    }
    this.running = true
    this.again = false
    const next = await this.register().catch((error: unknown) => {
      console.warn('[phone-access] could not answer a phone', error)
      return RETRY_MAX_MS
    })
    this.running = false
    // An outage waits its turn even if something asked meanwhile.
    this.schedule(this.again && this.failures === 0 ? 0 : next)
  }

  /** One register and the answers it asks for; how long until the next. */
  private async register(): Promise<number> {
    const { invites, signedInAccount } = this.deps.cloud
    const { serving } = this
    await this.phones.load()
    const computer = this.deps.computer()
    // Signing out, quitting or not ready yet: ask nothing.
    if (!computer || !signedInAccount()) {
      return REGISTER_INTERVAL_MS
    }
    this.phones.retrySave()
    // First, as phones list only a computer whose key the sign-in service knows.
    await this.deps.keyTold()
    // A pairing reset meanwhile gave this computer another key.
    if (this.serving !== serving || this.deps.computer()?.publicKey !== computer.publicKey) {
      return 0
    }
    const unavailable: PhoneOpenRefusal | null = relayBlocked() ? 'company_rule' : null
    const details = await this.deps.details?.()
    const body = { v: 1, ...computer, ...details, ...(unavailable ? { unavailable } : {}) }
    const result = await invites.callComputers(THIS_COMPUTER_PATH, body, ComputerRegisterSchema)
    if (this.serving !== serving) {
      return 0
    }
    if (!result.ok) {
      return this.failed(result)
    }
    this.failures = 0
    const { openRequests, computerAsks = [], removedSessionIds, serverNow, wake } = result.value
    void invites.offerComputers(wake?.wakeUrl ?? null)
    this.phones.heard(removedSessionIds)
    this.teammates.heard(result.value.removedShareSessionIds)
    const listed = new Set(openRequests.map((request) => request.requestId))
    this.approvals.keepOnly(listed)
    let resendMs = 0
    for (const request of openRequests) {
      if (request.expiresAt > serverNow && this.serving === serving) {
        resendMs = Math.max(resendMs, await this.answer(request, request.expiresAt - serverNow))
      }
    }
    for (const ask of computerAsks) {
      if (ask.expiresAt > serverNow && this.serving === serving) {
        const againMs = await this.answerComputer(ask)
        resendMs = againMs && resendMs ? Math.min(resendMs, againMs) : againMs || resendMs
      }
    }
    // Within a sixth either way, so computers that started together drift apart.
    const jitter = 1 + ((this.deps.random ?? Math.random)() * 2 - 1) / 6
    let nextMs = (wake?.safetyPollMs ?? REGISTER_INTERVAL_MS) * jitter
    for (const [requestId, code] of this.codes) {
      const graceMs =
        code.taken === 'unknown' ? code.expiresAt + UNKNOWN_CODE_GRACE_MS - serverNow : 0
      if (graceMs > 0) {
        nextMs = Math.min(nextMs, graceMs)
      } else if (!listed.has(requestId)) {
        this.discardUnused(code)
        this.codes.delete(requestId)
      }
    }
    return resendMs || nextMs
  }

  private failed(failure: ConnectorFailure): number {
    // No such route: rolled back, or the switch is off there. No reopened socket excuses that.
    if (failure.status === 404) {
      this.failures = 2
      this.deps.cloud.invites.releaseComputers()
      return RETRY_MAX_MS
    }
    const doublings = RETRY_DOUBLINGS + this.failures++
    return connectorRetryDelayMs(doublings, failure, this.deps.random ?? Math.random, RETRY_MAX_MS)
  }

  private discardUnused({ deviceId, taken }: MadeCode): void {
    if (taken !== true) {
      this.deps.discardCode(deviceId)
    }
  }

  /** What a connected phone's newer pass proves, or why it doesn't count. */
  async renew(phone: AccountPhone, token: string): Promise<PhonePass | string> {
    await this.deps.phones.load()
    const pass = await this.deps.passes.verify(token)
    if (typeof pass === 'string') {
      return pass
    }
    if (pass.sessionId !== phone.sessionId || pass.phoneKey !== phone.phoneKey) {
      return 'bad_pass'
    }
    return this.serving === null
      ? 'try_again'
      : (this.refusal(pass) ?? this.unapproved(pass) ?? pass)
  }

  private unapproved(phone: PhonePass): PhoneOpenRefusal | null {
    return this.approvals.isApproved(phone) ? null : 'confirm_declined'
  }

  private refusal(phone: PhonePass): PhoneOpenRefusal | null {
    // Making a code takes time too.
    if (phone.until <= Date.now()) {
      return 'pass_expired'
    }
    return phoneOpenRefusal({
      phone,
      account: this.deps.cloud.signedInAccount(),
      removedSessionIds: this.deps.phones.sessionIds(),
      kind: this.deps.kind,
      relayBlocked: relayBlocked()
    })
  }

  /** As `answer`, for another computer of the account. */
  private async answerComputer(ask: PendingComputerAsk): Promise<number> {
    const answer = (await this.deps.answerComputer?.(ask)) ?? null
    if (answer === null) {
      return 0
    }
    if (answer === 'later') {
      return COMPUTER_RETRY_MS
    }
    const path = computerOpenPath(ask.requestId)
    const sent = await this.deps.cloud.invites.callComputers(path, answer, z.undefined())
    const lost = !sent.ok && (sent.status === null || sent.status >= 500 || sent.status === 429)
    return lost ? Math.max(COMPUTER_RETRY_MS, sent.retryAfterMs ?? 0) : 0
  }

  /** How soon the answer should go again; 0 once the cloud took or settled it, or while a person decides. */
  private async answer(request: PendingComputerOpen, leftMs: number): Promise<number> {
    const { cloud, discardCode, passes } = this.deps
    const { requestId } = request
    const { serving } = this
    const pass = await passes.verify(request.phonePass)
    if (this.serving !== serving) {
      return 0
    }
    if (pass === 'try_again') {
      return ANSWER_RETRY_MS
    }
    let code = this.codes.get(requestId) ?? null
    const refusal = () => {
      if (typeof pass === 'string') {
        return pass
      }
      return code && code.phoneKey !== pass.phoneKey ? 'bad_pass' : this.refusal(pass)
    }
    let reason: PhoneOpenRefusal | null = refusal()
    if (!reason && typeof pass !== 'string') {
      const phoneName = readableName(request.deviceName) || null
      const verdict = this.approvals.verdict({ requestId, phoneName, leftMs }, pass)
      if (verdict === 'waiting') {
        return 0
      }
      reason = verdict === 'approved' ? null : verdict
    }
    if (!reason && !code && typeof pass !== 'string') {
      code = await makePhoneCode(this.deps, request, pass)
      // Signed out, switched off or ruled out while the code was made.
      reason = refusal() ?? this.unapproved(pass)
      if (this.serving !== serving) {
        if (code) {
          discardCode(code.deviceId)
        }
        return 0
      }
      if (code) {
        this.codes.set(requestId, code)
      }
    }
    if (reason && code) {
      discardCode(code.deviceId)
      this.codes.delete(requestId)
      code = null
    }
    const sent = await cloud.invites.callComputers(
      computerOpenPath(requestId),
      code?.answer ?? { v: 1, state: 'refused', reason: reason ?? 'failed' },
      z.undefined()
    )
    if (sent.ok) {
      if (code) {
        code.taken = true
      }
      return 0
    }
    const lost = sent.status === null || sent.status >= 500
    if (lost || sent.status === 429) {
      if (code && lost && code.taken === false) {
        code.taken = 'unknown'
      }
      return Math.max(ANSWER_RETRY_MS, sent.retryAfterMs ?? 0)
    }
    // Refused for good. After a lost reply that can mean the phone already has it.
    if (code?.taken === false) {
      discardCode(code.deviceId)
      this.codes.delete(requestId)
    }
    return 0
  }
}
