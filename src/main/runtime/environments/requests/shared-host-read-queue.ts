import type { RuntimeRpcResponse } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { sharedHostKey } from '../../../../shared/remote-runtime/pairing/shared-host-keys'
import { RuntimeRpcCallQueuePool } from '../../../../shared/remote-runtime/rpc/runtime-rpc-call-queue'
import { isLargeListRuntimeMethod } from '../../../../shared/remote-runtime/rpc/runtime-rpc-read-lanes'
import { sharedHostFirstRoute } from '../../../bots/shared-with-me/shared-host-routes'

// One long list at a time for each shared agent's host, so the rest of its link stays free.
const lists = new RuntimeRpcCallQueuePool(1)

/** A shared agent's long list, once its link's first route is known; null for every other call. */
export function enqueueSharedHostList<T>(
  environmentId: string,
  method: string,
  run: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> | null {
  if (!isLargeListRuntimeMethod(method) || !sharedHostKey(environmentId)) {
    return null
  }
  return lists.enqueue(
    environmentId,
    method,
    async () => {
      await sharedHostFirstRoute(environmentId)
      return run()
    },
    0,
    signal
  )
}

// Reads the window asks for several times while it opens.
const REPEATED_READS = new Set([
  'bots.list',
  'bots.chatTree',
  'bots.chats.own',
  'bots.activity',
  'bots.tools.list',
  'bots.agentChoices',
  'bots.composio.status',
  'agentSession.modelCatalog',
  'agentActivity.orchestration'
])
type Answer = Promise<RuntimeRpcResponse<unknown>>
const waiting = new Map<string, Answer>()

/** Runs `queue` for a shared agent's read, or joins the same read while that one still waits its turn. */
export function joinQueuedSharedHostRead(
  environmentId: string,
  method: string,
  /** All that shapes the call; null when it is one caller's own (cancellable, prepared). */
  shape: readonly unknown[] | null,
  run: () => Answer,
  queue: (run: () => Answer) => Answer
): Answer {
  if (!shape || !REPEATED_READS.has(method) || !sharedHostKey(environmentId)) {
    return queue(run)
  }
  const key = JSON.stringify([environmentId, method, ...shape])
  const queued = waiting.get(key)
  if (queued) {
    return queued
  }
  let sent = false
  const started = (): void => {
    sent = true
    waiting.delete(key)
  }
  const read = queue(() => {
    // Sent from here on, its answer may predate what a later caller asks after.
    started()
    return run()
  })
  if (!sent) {
    waiting.set(key, read)
    read.catch(started)
  }
  return read
}
