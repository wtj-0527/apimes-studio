// Answers another computer of the account that asks to open this one, with nobody here clicking anything.
import { sealComputerCode } from '../../../shared/bots/sharing/bot-team-share-seal'
import type {
  ComputerOpenAnswer,
  ComputerRefusal,
  PendingComputerAsk
} from '../../../shared/connector-computer-contract'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import type { DesktopInvite } from '../../../shared/apimes/desktop-remote'
import { readableName } from '../../connector-cloud/connector-places'
import { serverNow } from '../../network/server-clock'
import type { DesktopApi } from './desktop-api'
import { removedVerdict, withUnsure } from './removed-computers'
import { readAsk, type AskPayload } from './same-account-ask'

const WINDOW_MS = 10 * 60_000
const MAX_ASKS_EACH = 6
const MAX_ASKS_ALL = 20
// An ask is only good for minutes, so older answers are never looked up again.
const REMEMBER_MS = 10 * 60_000

type Answered = { requestId: string; answer: ComputerOpenAnswer | null; at: number }
type HostSession = {
  api: Pick<DesktopApi, 'local' | 'save' | 'current' | 'userId'>
  publicKey: () => string | null
  /** The user's switch for direct connections. */
  allowsDirect: () => boolean
  /** Whether connecting would start the account's trial. */
  startsTrial: () => boolean
  /** Learns which install each removed computer is, so another computer isn't taken for one. */
  learnMarks: () => Promise<void>
  reserve: (reservation: {
    deviceKey: string
    mark?: string
    allowed: () => boolean
  }) => Promise<DesktopInvite | undefined>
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
      answer = refused(this.reason(ask.deviceKey, read) ?? serviceRefusal(error))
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
    const { mark } = ask
    if (api.local.removed?.some((entry) => entry.state === 'removed' && !entry.mark)) {
      await learnMarks()
    }
    const reason = this.reason(deviceKey, ask)
    if (reason) {
      if (reason === 'computer_removed') {
        await this.rememberUnsure(deviceKey, ask)
      }
      return refused(reason)
    }
    const invite = await reserve({
      deviceKey,
      mark,
      allowed: () => this.reason(deviceKey, ask) === null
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

  /** Why this computer may not connect right now. */
  private reason(deviceKey: string, { mark, trial }: AskPayload): ComputerRefusal | null {
    const { api, allowsDirect, startsTrial } = this.session
    if (!api.current()) {
      return 'not_this_account'
    }
    if (!allowsDirect()) {
      return 'direct_off'
    }
    if (removedVerdict(api.local.removed ?? [], { deviceKey, mark }) !== 'allowed') {
      return 'computer_removed'
    }
    return startsTrial() && !trial ? 'trial_needed' : null
  }

  private async rememberUnsure(deviceKey: string, { mark, name }: AskPayload) {
    const { api } = this.session
    const entries = api.local.removed ?? []
    // One known to be a removed computer is already in the list, under its earlier key.
    const one = { deviceKey, mark, name: readableName(name) }
    const next = removedVerdict(entries, one) === 'unsure' ? withUnsure(entries, one) : null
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
  return message === 'studio_plan_required'
    ? message
    : message === 'rate_limited'
      ? 'too_many'
      : 'failed'
}
