// Where a shared bot's pairing got to, in this computer's own trace: codes only, never text a server or
// library wrote, and the share's id cut short, enough to match the two computers' logs.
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
