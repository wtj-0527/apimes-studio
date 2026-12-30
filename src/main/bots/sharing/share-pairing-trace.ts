// Where a shared bot's pairing got to, in this computer's own trace: codes only, never text a server or
// library wrote, and the share's id cut short, enough to match the two computers' logs.
import type { ShareDirectTry } from '#shared/apimes/link-path/share-path-client'
import { startSpan } from '../../observability/tracer'

export type ShareStep = 'mint' | 'offer' | 'accept' | 'offer_wait'

const CODE =
  /^(?:[a-z0-9_]{1,64}|net::ERR_[A-Z0-9_]{1,64}|E[A-Z0-9_]{1,32}|[A-Z][A-Za-z]{1,32}Error)$/
const codeOnly = (text: string | null | undefined) =>
  text === null || text === undefined ? undefined : CODE.test(text) ? text : 'other'

export function traceShareStep(
  step: ShareStep,
  shareId: string,
  result: {
    outcome: 'done' | 'retry' | 'failed' | 'waiting'
    code?: string | null | undefined
    /** null: no HTTP answer. */
    status?: number | null | undefined
    cause?: string | undefined
  }
): void {
  startSpan('share.pairing', {
    attributes: {
      step,
      share: shareId.slice(0, 8),
      outcome: result.outcome,
      code: codeOnly(result.code),
      status: result.status === null ? 'none' : result.status,
      cause: codeOnly(result.cause)
    }
  }).end()
}

/** Each try at a direct route on a teammate's computer: how far it got and why it ended, never an address. */
export function traceShareDirectTry(shareId: string, tried: ShareDirectTry): void {
  startSpan('share.direct', {
    attributes: {
      share: shareId.slice(0, 8),
      step: tried.stage,
      outcome: tried.error ? 'failed' : 'done',
      code: codeOnly(tried.error?.message),
      tookMs: tried.durationMs
    }
  }).end()
}

/** Messages went back from a direct route to the relay, or the link ended: why, and how long it held. */
export function traceShareDirectLeft(shareId: string, reason: string, heldMs: number): void {
  startSpan('share.direct', {
    attributes: { share: shareId.slice(0, 8), step: 'left', code: codeOnly(reason), heldMs }
  }).end()
}

/** The owner's computer began or stopped letting this device go direct. */
export function traceShareDirectOffered(shareId: string, offered: boolean): void {
  startSpan('share.direct', {
    attributes: {
      share: shareId.slice(0, 8),
      step: 'offered',
      outcome: offered ? 'done' : 'stopped'
    }
  }).end()
}
