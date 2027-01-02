import type { ReportJournal } from '../accounts/report-journal.js'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DRAINED } from '../connections/host-session-close.js'
import type { HostSessionRegistry } from '../connections/host-session-registry.js'
import { RelayStoreError } from '../credentials/relay-store-error.js'
import {
  FORWARDER_PATH,
  FORWARDER_TIMING,
  type ForwarderOp,
  type ForwarderRequest,
  type ForwarderTiming,
  type HeartbeatAnswer
} from './forwarder-protocol.js'

/** The forwarder's line to the relay that schedules. */
export class ForwarderClient {
  takesShareDevices = false
  private readonly timing: ForwarderTiming
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  private answeredAt = Date.now()
  private silent = false

  constructor(
    readonly schedulerUrl: string,
    private readonly key: string,
    private readonly limits: { maxShareDevicesPerAccount?: number; desktop?: unknown },
    private readonly trafficDir: string,
    timing: Partial<ForwarderTiming> = {},
    private readonly journal?: ReportJournal
  ) {
    this.timing = { ...FORWARDER_TIMING, ...timing }
  }

  async ask<Op extends ForwarderOp, Answer>(op: Op, input: ForwarderRequest<Op>): Promise<Answer> {
    const body = JSON.stringify(input)
    const send = async () =>
      await fetch(new URL(FORWARDER_PATH + op, this.schedulerUrl), {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.key}` },
        body,
        signal: AbortSignal.timeout(this.timing.requestMs)
      })
    const response = await send().catch(async (error: unknown) => {
      // An idle connection closed just as it was reused; a slow answer is not asked for twice.
      if (error instanceof TypeError) {
        return await send()
      }
      throw error
    })
    const answer = (await response.json().catch(() => ({}))) as { result?: Answer; error?: string }
    if (response.status === 409 && answer.error) {
      throw new RelayStoreError(answer.error)
    }
    if (!response.ok) {
      throw new Error(`scheduler answered ${response.status}`)
    }
    return answer.result as Answer
  }

  start(sessions: HostSessionRegistry): void {
    const beat = async (): Promise<void> => {
      await this.beat(sessions)
      if (!this.stopped) {
        this.timer = setTimeout(() => void beat(), this.timing.heartbeatMs)
        this.timer.unref()
      }
    }
    void beat()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) {
      clearTimeout(this.timer)
    }
  }

  private async beat(sessions: HostSessionRegistry): Promise<void> {
    try {
      const controls: { userId: string; relayHostId: string }[] = []
      sessions.reviewSessions(({ state, identity, relayHostId }) => {
        if (state === 'active') {
          controls.push({ userId: identity.sub, relayHostId })
        }
        return null
      })
      const answer = await this.ask<'heartbeat', HeartbeatAnswer>('heartbeat', {
        controls,
        evidence: this.journal?.evidence(),
        trafficCounter: await this.trafficCounter(),
        desktop: Boolean(this.limits.desktop)
      })
      if (typeof answer.maintenance === 'boolean') {
        this.journal?.maintain(answer.maintenance)
      }
      this.answeredAt = Date.now()
      this.silent = false
      this.takesShareDevices = answer.takesShareDevices
      this.limits.maxShareDevicesPerAccount = answer.maxShareDevicesPerAccount
      const leave = new Set(answer.leave.map((host) => `${host.userId}\0${host.relayHostId}`))
      if (leave.size > 0) {
        sessions.reviewSessions(({ identity, relayHostId }) =>
          leave.has(`${identity.sub}\0${relayHostId}`) ? { ...DRAINED, sendDrainFirst: true } : null
        )
      }
    } catch {
      if (Date.now() - this.answeredAt < this.timing.unhealthyMs) {
        return
      }
      if (!this.silent) {
        this.silent = true
        console.error(JSON.stringify({ event: 'apimes_relay_forwarder_scheduler_silent' }))
      }
      // By now the scheduler has taken everyone back, so send them there.
      sessions.reviewSessions(() => ({ ...DRAINED, sendDrainFirst: true }))
    }
  }

  // All of the machine's traffic, which is what its plan counts. Unreadable, it must not relay.
  private async trafficCounter(): Promise<number> {
    const read = async (name: string) => Number((await readFile(join(this.trafficDir, name), 'utf8')).trim())
    const total = (await read('rx_bytes')) + (await read('tx_bytes'))
    if (!Number.isSafeInteger(total)) {
      throw new Error('traffic counter unreadable')
    }
    return total
  }
}
