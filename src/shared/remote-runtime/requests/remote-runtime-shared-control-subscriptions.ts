import { randomUUID } from 'node:crypto'
import type { RuntimeRpcResponse } from '../rpc/runtime-rpc-envelope'
import {
  getCleanupRequest,
  getSubscriptionId,
  isEndResult
} from '../control/remote-runtime-shared-control-protocol'
import {
  finishSharedControlSubscription,
  handleSharedControlSubscriptionResponse
} from '../control/remote-runtime-shared-control-state'
import type {
  SharedControlLogicalSubscription,
  SharedControlSubscriptionCallbacks
} from '../control/remote-runtime-shared-control-types'

export function createSharedControlSubscription<TResult>(args: {
  requestId: string
  method: string
  params: unknown
  retainedParamsBytes: number
  callbacks: SharedControlSubscriptionCallbacks<TResult>
}): SharedControlLogicalSubscription<TResult> {
  return {
    requestId: args.requestId,
    method: args.method,
    params: args.params,
    retainedParamsBytes: args.retainedParamsBytes,
    callbacks: args.callbacks,
    sent: false,
    closed: false,
    closeAfterReady: false,
    remoteSubscriptionId: null
  }
}

const RESTART_DELAYS_MS = [1000, 2000, 4000, 8000, 15_000, 30_000] as const

/**
 * The host dropped part of this stream. Its other streams go on, so only this one starts again: at
 * once, then ever more slowly while the host's queue stays too full for its first answer.
 */
export function restartSharedControlSubscription(args: {
  subscriptions: Map<string, SharedControlLogicalSubscription<unknown>>
  subscription: SharedControlLogicalSubscription<unknown>
  retire: (requestId: string) => void
  request: (method: string, params: unknown, idlePassive?: boolean) => void
  reopenChannel: (subscription: SharedControlLogicalSubscription<unknown>) => void
  send: (subscription: SharedControlLogicalSubscription<unknown>) => void
}): void {
  const { subscriptions, subscription } = args
  const onChannel = subscription.binaryChannel !== undefined
  // Closing a channel already ended its stream on the host.
  const cleanup = onChannel ? null : getCleanupRequest(subscription)
  if (cleanup) {
    args.request(cleanup.method, cleanup.params, subscription.idlePassive)
  }
  // The host runs each request id once per session.
  subscriptions.delete(subscription.requestId)
  args.retire(subscription.requestId)
  subscription.requestId = randomUUID()
  const restarts = subscription.restarts ?? 0
  subscription.restarts = restarts + 1
  subscriptions.set(subscription.requestId, subscription)
  if (onChannel) {
    args.reopenChannel(subscription)
  }
  subscription.sent = false
  if (restarts === 0) {
    sendRestart(args)
  } else {
    waitToRestart(args, RESTART_DELAYS_MS[Math.min(restarts, RESTART_DELAYS_MS.length) - 1])
  }
}

type SubscriptionRestart = Pick<
  Parameters<typeof restartSharedControlSubscription>[0],
  'subscriptions' | 'subscription' | 'send'
>

function sendRestart(args: SubscriptionRestart): void {
  replaySubscription(args.subscription, args.send, true)
  if (!args.subscription.sent) {
    waitToRestart(args, RESTART_DELAYS_MS[0])
  }
}

function waitToRestart(args: SubscriptionRestart, delayMs: number): void {
  const { subscriptions, subscription } = args
  const { requestId } = subscription
  subscription.remoteSubscriptionId = null
  // Nothing is in flight, so a close while waiting has no answer to wait for.
  subscription.awaitingResubscribe = false
  const timer = setTimeout(() => {
    // A reconnect may have sent it already.
    if (subscriptions.get(requestId) === subscription && !subscription.sent) {
      sendRestart(args)
    }
  }, delayMs)
  timer.unref?.()
}

export function handleSharedControlLogicalResponse(args: {
  subscriptions: Map<string, SharedControlLogicalSubscription<unknown>>
  subscription: SharedControlLogicalSubscription<unknown>
  response: RuntimeRpcResponse<unknown>
  /** `idlePassive`: the stream was background traffic, so its cleanup is too. */
  request: (method: string, params: unknown, idlePassive?: boolean) => void
}): void {
  if (!args.subscription.closeAfterReady) {
    handleSharedControlSubscriptionResponse(args.subscriptions, args.subscription, args.response)
    return
  }
  if (args.response.ok) {
    const subscriptionId = getSubscriptionId(args.response.result)
    // Pre-ready snapshot/live frames carry no server ID yet; wait for ready or end.
    if (!subscriptionId && !isEndResult(args.response.result)) {
      return
    }
    if (subscriptionId) {
      args.subscription.remoteSubscriptionId = subscriptionId
    }
    const cleanup = getCleanupRequest(args.subscription)
    if (cleanup) {
      args.request(cleanup.method, cleanup.params, args.subscription.idlePassive)
    }
  }
  finishSharedControlSubscription(args.subscriptions, args.subscription, false)
}

export function closeSharedControlLogicalSubscription(args: {
  subscriptions: Map<string, SharedControlLogicalSubscription<unknown>>
  subscription?: SharedControlLogicalSubscription<unknown>
  /** `idlePassive`: the stream was background traffic, so its cleanup is too. */
  request: (method: string, params: unknown, idlePassive?: boolean) => void
}): void {
  if (!args.subscription) {
    return
  }
  const cleanup = getCleanupRequest(args.subscription)
  if (cleanup) {
    finishSharedControlSubscription(args.subscriptions, args.subscription, false)
    args.request(cleanup.method, cleanup.params, args.subscription.idlePassive)
    return
  }
  if (
    (args.subscription.sent || args.subscription.awaitingResubscribe) &&
    cleanupNeedsRemoteSubscriptionId(args.subscription.method)
  ) {
    // Wait for the server ID, including during reconnect replay, or leak the in-flight subscription.
    args.subscription.closeAfterReady = true
    return
  }
  finishSharedControlSubscription(args.subscriptions, args.subscription, false)
}

export function sendSharedControlCleanupRequest(args: {
  deviceToken: string
  method: string
  params: unknown
  /** Tags the cleanup of a background stream so an idle host doesn't count it as use. */
  idlePassive?: boolean
  send: (payload: unknown) => boolean
}): string | null {
  // Send cleanup synchronously so socket close cannot race an async request.
  const requestId = randomUUID()
  const sent = args.send({
    id: requestId,
    deviceToken: args.deviceToken,
    method: args.method,
    params: args.params,
    ...(args.idlePassive ? { idlePassive: true } : {})
  })
  return sent ? requestId : null
}

export function replaySharedControlSubscriptions(args: {
  subscriptions: Map<string, SharedControlLogicalSubscription<unknown>>
  send: (subscription: SharedControlLogicalSubscription<unknown>) => void
  // Only reconnects tag replay; first connects use normal snapshot gates.
  tagReplayedResponses?: boolean
}): void {
  for (const subscription of args.subscriptions.values()) {
    // A channel stream never replays: one that ended with a socket is gone, and a new one is sent
    // by its own start, after its abort check.
    if (subscription.closeAfterReady || subscription.binaryChannel !== undefined) {
      continue
    }
    replaySubscription(subscription, args.send, args.tagReplayedResponses)
  }
}

function replaySubscription(
  subscription: SharedControlLogicalSubscription<unknown>,
  send: (subscription: SharedControlLogicalSubscription<unknown>) => void,
  tagReplayedResponses?: boolean
): void {
  subscription.sent = false
  subscription.remoteSubscriptionId = null
  // Defer a racing close until the replay response supplies the new server ID.
  subscription.awaitingResubscribe = true
  if (tagReplayedResponses) {
    subscription.pendingReplayTag = true
  }
  send(subscription)
}

export function finishCloseAfterReadySubscriptions(
  subscriptions: Map<string, SharedControlLogicalSubscription<unknown>>
): void {
  for (const subscription of Array.from(subscriptions.values())) {
    if (subscription.closeAfterReady) {
      finishSharedControlSubscription(subscriptions, subscription, false)
    }
  }
}

function cleanupNeedsRemoteSubscriptionId(method: string): boolean {
  return (
    method === 'accounts.subscribe' ||
    method === 'notifications.subscribe' ||
    method === 'runtime.clientEvents.subscribe' ||
    method === 'files.watch'
  )
}
