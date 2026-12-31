// Answers another computer of the account that asks to open this one, with nobody here clicking anything.
import { sealComputerCode } from '#shared/bots/sharing/bot-team-share-seal'
import type {
  ComputerOpenAnswer,
  ComputerRefusal,
  PendingComputerAsk
} from '#shared/connector-computer-contract'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '#shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import type { DesktopInvite } from '#shared/apimes/desktop-remote'
import { readableName } from '../../connector-cloud/connector-places'
import { serverNow } from '../../network/server-clock'
import type { DesktopApi } from './desktop-api'
import type { DesktopPass, DesktopProof } from './desktop-key-proof'
import { removedVerdict, withRefused } from './removed-computers'
import { readAsk, type AskPayload } from './same-account-ask'

const WINDOW_MS = 10 * 60_000
const MAX_ASKS_EACH = 6
const MAX_ASKS_ALL = 20
// An ask is only good for minutes, so older answers are never looked up again.
const REMEMBER_MS = 10 * 60_000

type Answered = { requestId: string; answer: ComputerOpenAnswer | null; at: number }
/** An invitation only one computer may claim, made for its own ask. */
export type Reservation = {
  deviceKey: string
  /** The sign-in the website bound that key to. */
  session: string
  logins: string[]
  mark?: string
  /** Asked again before the claim is approved. */
  allowed: () => boolean
}
type Asker = AskPayload & Pick<DesktopPass, 'session' | 'logins'> & { deviceKey: string }
type HostSession = {
  api: Pick<DesktopApi, 'local' | 'save' | 'current' | 'userId'>
  publicKey: () => string | null
  /** The user's switch for direct connections. */
  allowsDirect: () => boolean
  /** Whether connecting would start the account's trial. */
  startsTrial: () => boolean
  /** Learns which install each removed computer is, so another computer isn't taken for one. */
  learnMarks: () => Promise<void>
  proof: () => DesktopProof | undefined
  reserve: (reservation: Reservation) => Promise<DesktopInvite | undefined>
}

const refused = (reason: ComputerRefusal): ComputerOpenAnswer => ({
  v: 1,
  state: 'refused',
  reason
})

export class SameAccountHost {
  /** By signer and payload: a lost answer goes again unchanged, and a copied ask gets none. */
  private readonly answered = new Map<string, Answered>()
  private readonly recent: { deviceKey: string; at: number }[] = []
  constructor(private session: HostSession) {}

  /** 'later' while another invitation is in use here; null while this ask is already being answered. */
  async answer({
    requestId,
    ask
  }: PendingComputerAsk): Promise<ComputerOpenAnswer | 'later' | null> {
    const { api, publicKey } = this.session
    this.forgetOld()
    const key = `${ask.deviceKey}.${ask.payload}`
    const earlier = this.answered.get(key)
    if (earlier) {
      return earlier.requestId === requestId ? earlier.answer : refused('expired')
    }
    const read = readAsk(ask, { userId: api.userId, to: publicKey() ?? '', now: serverNow() })
    if (!read) {
      return refused('expired')
    }
    const kept: Answered = { requestId, answer: null, at: performance.now() }
    this.answered.set(key, kept)
    let answer: ComputerOpenAnswer | 'later' = refused('failed')
    try {
      answer = await this.decide(requestId, ask.deviceKey, read)
    } catch (error) {
      answer = refused(this.switchedOff(read) ?? serviceRefusal(error))
    } finally {
      if (answer === 'later') {
        this.answered.delete(key)
      } else {
        kept.answer = answer
      }
    }
    return answer
  }

  private async decide(requestId: string, deviceKey: string, ask: AskPayload) {
    const { api, learnMarks, reserve } = this.session
    if (this.tooMany(deviceKey)) {
      return refused('too_many')
    }
    const counted = { deviceKey, at: performance.now() }
    this.recent.push(counted)
    const asker = await this.proven(deviceKey, ask)
    if (typeof asker === 'string') {
      return refused(asker)
    }
    const { mark, session, logins } = asker
    if (api.local.removed?.some((entry) => entry.state === 'removed' && !entry.mark)) {
      await learnMarks()
    }
    const reason = this.reason(asker)
    if (reason) {
      if (reason === 'computer_removed') {
        await this.rememberRefused(asker)
      }
      return refused(reason)
    }
    const invite = await reserve({
      deviceKey,
      session,
      logins,
      mark,
      allowed: () => this.reason(asker) === null
    })
    if (!invite) {
      this.recent.splice(this.recent.indexOf(counted), 1)
      return 'later' as const
    }
    const sealedCode = sealComputerCode(NODE_PAIRED_E2EE_PRIMITIVES, {
      sealKey: ask.sealKey,
      code: { v: 1, requestId, pairingUrl: invite.code }
    })
    return { v: 1, state: 'opened', sealedCode } as const
  }

  /** The asker, once the website's word for its key is checked, and this computer's own is there. */
  private async proven(deviceKey: string, ask: AskPayload): Promise<Asker | ComputerRefusal> {
    const off = this.switchedOff(ask)
    if (off) {
      return off
    }
    const proof = this.session.proof()
    if (!proof || !ask.pass) {
      return 'device_unproven'
    }
    const pass = await proof.read(ask.pass)
    if (pass === 'try_again') {
      return 'failed'
    }
    if (
      pass === 'bad_pass' ||
      pass.userId !== this.session.api.userId ||
      pass.deviceKey !== deviceKey
    ) {
      return 'device_unproven'
    }
    try {
      await proof.own()
    } catch (error) {
      return error instanceof Error && error.message === 'sign_in_again'
        ? 'host_unproven'
        : 'failed'
    }
    return { ...ask, deviceKey, session: pass.session, logins: pass.logins }
  }

  /** Why this computer may not connect right now. */
  private reason(asker: Asker): ComputerRefusal | null {
    const off = this.switchedOff(asker)
    if (off && off !== 'trial_needed') {
      return off
    }
    const removed = this.session.api.local.removed ?? []
    return removedVerdict(removed, asker) === 'allowed' ? off : 'computer_removed'
  }

  private switchedOff({ trial }: AskPayload): ComputerRefusal | null {
    const { api, allowsDirect, startsTrial } = this.session
    if (!api.current()) {
      return 'not_this_account'
    }
    if (!allowsDirect()) {
      return 'direct_off'
    }
    return startsTrial() && !trial ? 'trial_needed' : null
  }

  private async rememberRefused({ deviceKey, mark, logins, name }: Asker) {
    const { api } = this.session
    const one = { deviceKey, mark, logins, name: readableName(name) }
    const next = withRefused(api.local.removed ?? [], one)
    if (next) {
      api.local.removed = next
      await api.save()
    }
  }

  private tooMany(deviceKey: string) {
    return (
      this.recent.length >= MAX_ASKS_ALL ||
      this.recent.filter((one) => one.deviceKey === deviceKey).length >= MAX_ASKS_EACH
    )
  }

  private forgetOld() {
    const now = performance.now()
    while (this.recent[0] && this.recent[0].at <= now - WINDOW_MS) {
      this.recent.shift()
    }
    for (const [payload, { at }] of this.answered) {
      if (at <= now - REMEMBER_MS) {
        this.answered.delete(payload)
      }
    }
  }
}

function serviceRefusal(error: unknown): ComputerRefusal {
  const message = error instanceof Error ? error.message : ''
  return message === 'studio_plan_required' || message === 'device_unproven'
    ? message
    : message === 'rate_limited'
      ? 'too_many'
      : 'failed'
}
