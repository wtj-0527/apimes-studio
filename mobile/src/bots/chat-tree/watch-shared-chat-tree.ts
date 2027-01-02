import type { BotChatTreeRead } from '../../../../src/shared/bots/chat-tree/bot-chat-tree'
import { startUnrefTimeout } from '../../../../src/shared/timers/unref-timeout'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { HostMethodReply } from '../../host-screen/sidebar-feed/host-sidebar-feed-operations'

// A shared link has session status but no botsChanged. Coalesce bursts, including changes during a read.
export function watchSharedChatTree(
  client: Pick<RpcClient, 'subscribe'>,
  read: () => Promise<HostMethodReply<BotChatTreeRead>>,
  publish: (answer: HostMethodReply<BotChatTreeRead>) => void
): () => void {
  let stopped = false
  let reading = false
  let dirty = false
  let timer: ReturnType<typeof startUnrefTimeout> | undefined
  let retry = 3000
  let stream = false
  let scheduled = false
  const schedule = (delay: number) => {
    timer?.cancel()
    timer = startUnrefTimeout(refresh, delay)
  }
  async function refresh() {
    if (stopped) {
      return
    }
    reading = true
    dirty = false
    scheduled = false
    const answer = await read()
    if (stopped) {
      return
    }
    reading = false
    publish(answer)
    if (dirty) {
      scheduled = true
      schedule(500)
    } else if (answer.kind === 'answered') {
      retry = 3000
      const replying = answer.value.chats.some(
        (chat) => chat.live === 'replying' && !chat.waitsOnBackground
      )
      const background = answer.value.chats.some((chat) => chat.waitsOnBackground)
      schedule(replying ? 3000 : !stream ? 12000 : background ? 30000 : 60000)
    } else {
      schedule(retry)
      retry = Math.min(retry * 2, 30000)
    }
  }
  const onFrame = (event: unknown) => {
    if (stopped || !event || typeof event !== 'object' || !('type' in event)) {
      return
    }
    if (event.type === 'error' || event.type === 'end') {
      stream = false
    } else if (event.type === 'snapshot' || event.type === 'status' || event.type === 'removed') {
      stream = true
    } else {
      return
    }
    if (reading) {
      dirty = true
    } else if (!scheduled) {
      scheduled = true
      schedule(500)
    }
  }
  let stop: (() => void) | undefined
  try {
    stop = client.subscribe('agentSession.subscribeStatus', {}, onFrame)
  } catch {
    stream = false
  }
  timer?.cancel()
  void refresh()
  return () => {
    stopped = true
    timer?.cancel()
    stop?.()
  }
}
