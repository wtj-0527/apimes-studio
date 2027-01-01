import { isMobileMethodUnavailableError } from '../../transport/rpc/mobile-method-unavailable'
import * as z from 'zod'
import { cpuPercentBetween, type HostLoad } from '../../../../src/shared/diagnostics/host-load'
import type { OutputVolume, VolumeChange } from '../../../../src/shared/diagnostics/output-volume'
import { defineRpcOperation, runRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

const loadOperation = defineRpcOperation({
  name: 'computer.load',
  method: 'diagnostics.hostLoad',
  acceptance: 'require-result-or-throw',
  barrier: 'on-settle',
  read: rpcResultVariant(
    'load',
    z.object({
      cpuBusyMs: z.number(),
      cpuTotalMs: z.number(),
      usedMemory: z.number(),
      totalMemory: z.number().positive(),
      disk: z.object({ free: z.number(), total: z.number().positive() }).optional()
    })
  )
})
const volumeOperation = defineRpcOperation({
  name: 'computer.volume',
  method: 'diagnostics.outputVolume',
  acceptance: 'require-result-or-throw',
  barrier: 'on-settle',
  read: rpcResultVariant(
    'volume',
    z.union([
      z.object({ level: z.number().int().min(0).max(100), muted: z.boolean() }),
      z.enum(['unsupported', 'absent', 'hidden'])
    ])
  )
})

export type Sample = HostLoad & { at: number; cpu: number | null; start: boolean }
export type Failure = 'update' | 'failed'
function failure(error: unknown): Failure {
  if (!(error instanceof Error)) {
    return 'failed'
  }
  const [code] = error.message.split(':', 1)
  return isMobileMethodUnavailableError(code, error.message) ? 'update' : 'failed'
}
const options = { failWhenDisconnected: true, timeoutMs: 5000, budgetSpansConnect: true }
export function monitorComputer(
  client: Pick<RpcClient, 'sendRequest'>,
  onLoad: (value: Sample | Failure) => void,
  onVolume: (value: OutputVolume | Failure) => void
) {
  const controller = new AbortController()
  const { signal } = controller
  let previous: HostLoad | undefined
  let loadTimer: ReturnType<typeof setTimeout> | undefined
  async function poll() {
    let delay = 5000
    try {
      const load = await runRpcOperation(client, loadOperation, null, { ...options, signal })
      if (signal.aborted) {
        return
      }
      onLoad({
        ...load,
        at: Date.now(),
        cpu: previous ? cpuPercentBetween(previous, load) : null,
        start: !previous
      })
      if (!previous) {
        delay = 1500
      }
      previous = load
    } catch (error) {
      if (signal.aborted) {
        return
      }
      previous = undefined
      const reason = failure(error)
      onLoad(reason)
      if (reason === 'update') {
        return
      }
    }
    loadTimer = setTimeout(() => void poll(), delay)
  }
  void poll()
  const writer = volumeSession(
    (change) =>
      runRpcOperation(client, volumeOperation, change, {
        ...options,
        signal: Object.keys(change).length ? undefined : signal
      }),
    onVolume
  )
  return {
    change: writer.change,
    stop() {
      controller.abort()
      clearTimeout(loadTimer)
      writer.stop()
    }
  }
}

// One outstanding request. A newer edit replaces the queued level and invalidates the old reply.
export function volumeSession(
  request: (change: VolumeChange) => Promise<OutputVolume>,
  publish: (value: OutputVolume | Failure) => void
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: VolumeChange | undefined
  let busy = false
  let dragging = false
  let stopped = false
  let nextWrite = 0
  function schedule() {
    clearTimeout(timer)
    if (busy) {
      return
    }
    if (pending) {
      const delay = dragging ? nextWrite - Date.now() : 0
      if (delay > 0) {
        timer = setTimeout(() => void send(), delay)
      } else {
        void send()
      }
    } else if (!stopped && !dragging) {
      timer = setTimeout(() => void send(), 3000)
    }
  }
  async function send() {
    const change = pending
    pending = undefined
    busy = true
    if (change) {
      nextWrite = Date.now() + 150
    }
    const result = await request(change ?? {}).catch(failure)
    busy = false
    if (!stopped && !pending && !dragging) {
      publish(result)
      if (result === 'hidden' || result === 'update') {
        return
      }
    }
    schedule()
  }
  void send()
  return {
    change(change: VolumeChange, final: boolean) {
      if (stopped) {
        return
      }
      pending = { ...pending, ...change }
      dragging = !final
      schedule()
    },
    stop() {
      stopped = true
      clearTimeout(timer)
      if (dragging) {
        pending = undefined
      }
    }
  }
}
