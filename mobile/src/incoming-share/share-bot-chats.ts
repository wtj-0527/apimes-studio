import {
  botOwnChatTree,
  orderBotChats,
  type BotChatTreeRead
} from '../../../src/shared/bots/chat-tree/bot-chat-tree'
import { isBotGroupMemberSession } from '../../../src/shared/bots/groups/bot-group'
import type { PhoneBot } from '../bots/core/host-bots-operations'
import type { AgentDotState } from '../worktree/agent-lineage/agent-row-display'

export type BotChat = {
  sessionId: string
  title: string
  used: number
  home: boolean
  closed: boolean
  workers: { paneKey: string; hostId?: string }[]
  dotState?: AgentDotState
  observed: number
}
export const markLifetime = 30_000

export function shareBotChats(
  tree: BotChatTreeRead,
  bot: Pick<PhoneBot, 'shareViewer'>,
  observed: number
): BotChat[] {
  return orderBotChats(botOwnChatTree(tree).chats).flatMap((chat): BotChat[] => {
    const sessionId = chat.liveSessionId ?? chat.chatId
    if (
      chat.run ||
      chat.homeOf ||
      chat.origin === 'automation' ||
      isBotGroupMemberSession(sessionId) ||
      (chat.person && chat.person.accountId !== bot.shareViewer?.accountId)
    ) {
      return []
    }
    return [
      {
        sessionId,
        title: chat.title,
        closed: chat.closed,
        used: chat.lastActiveAt,
        home: chat.origin === 'home' && !chat.closed,
        dotState:
          chat.closed || chat.live === 'idle'
            ? undefined
            : chat.live === 'needs-you'
              ? 'permission'
              : chat.waitsOnBackground
                ? 'monitoring'
                : 'working',
        observed,
        workers: [...chat.running, ...chat.finished].flatMap((w) =>
          w.paneKey && !w.run ? [{ paneKey: w.paneKey, hostId: w.hostId }] : []
        )
      }
    ]
  })
}
