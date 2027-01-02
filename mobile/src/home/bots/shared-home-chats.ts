import type { BotChatTreeChat } from '../../../../src/shared/bots/chat-tree/bot-chat-tree'
import { isBotGroupMemberSession } from '../../../../src/shared/bots/groups/bot-group-member-session'
import type { HomeBotRow } from './home-bot-row-views'
import type { MobileBotAvatarSource } from '../../bots/host-bot-row-facts'

export type SharedHomeChat = Pick<
  BotChatTreeChat,
  'chatId' | 'title' | 'origin' | 'live' | 'waitsOnBackground' | 'preview' | 'lastActiveAt'
>

// The host projects Home for its reader. Unattributed side chats may belong to anyone.
export function sharedHomeChats(
  chats: readonly BotChatTreeChat[],
  accountId?: string
): SharedHomeChat[] {
  const home = chats.find((chat) => chat.origin === 'home' && !chat.closed)
  const viewer = home?.person?.accountId ?? accountId
  if (accountId && viewer !== accountId) {
    return []
  }
  return chats.flatMap((chat) => {
    if (
      (chat.origin !== 'home' && chat.origin !== 'side') ||
      !chat.chatId ||
      chat.closed ||
      chat.run ||
      isBotGroupMemberSession(chat.chatId) ||
      (chat !== home && (!viewer || chat.person?.accountId !== viewer))
    ) {
      return []
    }
    const { chatId, title, origin, live, waitsOnBackground, preview, lastActiveAt } = chat
    return [
      {
        chatId,
        title,
        origin,
        live,
        waitsOnBackground,
        preview,
        lastActiveAt: Math.max(lastActiveAt, chat.turnDone?.at ?? 0)
      }
    ]
  })
}

export type SharedHomeThread = {
  key: string
  hostId: string
  timeAt: number
  environmentId: string
  avatar: MobileBotAvatarSource
  botName: string
  chat: SharedHomeChat
}

export function sharedHomeThreads(rows: readonly HomeBotRow[]): SharedHomeThread[] {
  return rows.flatMap((row) =>
    row.kind !== 'shared' || row.offline
      ? []
      : (row.chats ?? []).flatMap((chat) =>
          chat.live === 'needs-you' || (chat.live === 'idle' && !chat.lastActiveAt)
            ? []
            : [
                {
                  key: JSON.stringify([row.identity, chat.chatId]),
                  hostId: row.pairedHostId,
                  timeAt: chat.lastActiveAt,
                  environmentId: row.environmentId,
                  avatar: row.avatar,
                  botName: row.title,
                  chat
                }
              ]
        )
  )
}
