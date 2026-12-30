import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  useSharedBotHostOf,
  useTeamSharingOffered
} from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import type { Bot } from '#shared/bot-types'
import type { BotChatTreeChat } from '#shared/bots/chat-tree/bot-chat-tree'
import type { BotRowLineChat } from '#shared/bots/sidebar/bot-row-line'
import { botSidebarListedChats } from '#shared/bots/sidebar/bot-sidebar-chat-groups'
import type { BotSidebarChatView } from '#shared/bots/sidebar/bot-sidebar-tree'
import {
  pageBotTeammateChats,
  splitBotTeammateChats
} from '#shared/bots/sidebar/bot-sidebar-teammate-chats'

/** The list's rows split into the owner's own and the teammates' after them. */
export function splitTeammateViews<T>(
  views: readonly BotSidebarChatView<T>[]
): [own: BotSidebarChatView<T>[], teammates: BotSidebarChatView<T>[]] {
  return [
    views.filter(({ chat }) => chat.sharedWith === undefined),
    views.filter(({ chat }) => chat.sharedWith !== undefined)
  ]
}

/** The chats the bot's list shows: the owner's own, then the page of its teammates'. */
export function useBotSidebarTeammateChats(
  bot: Bot,
  chats: readonly BotChatTreeChat[],
  ownChats: readonly BotRowLineChat[] | undefined,
  steps: number,
  /** The chat in front and one being revealed, which stay listed past the cap. */
  heldChatIds: readonly (string | undefined)[]
): { listed: BotChatTreeChat[]; pagedOut: ReadonlySet<string>; more: number } {
  const t = useTranslate()
  const offered = useTeamSharingOffered()
  const sharedHost = useSharedBotHostOf(bot.hostId)
  const { shares, shareViewer } = bot
  const owned = offered && !sharedHost
  const { own, teammates } = useMemo(
    () => splitBotTeammateChats(owned ? { shares, shareViewer } : {}, chats, t),
    [owned, shares, shareViewer, chats, t]
  )
  // Only theirs, so moving between the owner's own chats rebuilds nothing.
  const held = teammates
    .filter((chat) => heldChatIds.includes(chat.chatId))
    .map((chat) => chat.chatId)
    .join('\n')
  const { shown, pagedOut, more } = useMemo(() => {
    const ids = new Set(held.split('\n'))
    return pageBotTeammateChats(teammates, steps, (chat) => ids.has(chat.chatId))
  }, [teammates, steps, held])
  const listed = useMemo(
    () => [...botSidebarListedChats(own, ownChats), ...shown],
    [own, ownChats, shown]
  )
  return { listed, pagedOut, more }
}
