// The chats teammates have with an agent its owner shares, as the owner's list shows them after the
// owner's own: named by person, never unread or waiting, the newest few first. Listing only.
import type { Bot } from '../../bot-types'
import { visibleWithOverflow } from '../../list-overflow'
import {
  CHAT_TREE_CAPS,
  type BotChatTranslate,
  type BotChatTreeChat
} from '../chat-tree/bot-chat-tree'
import { botHomePlaceholderAccount } from '../chats/bot-home-of'
import { botShareUsable } from '../sharing/bot-team-shares'
import type { BotSidebarChatTrailing } from './bot-sidebar-tree'

const TEAMMATE_CHATS_SHOWN = 3

/** Where a list keeps the "Show more" steps of these chats, beside its chats' own; not a chat id. */
export const TEAMMATE_CHATS_STEPS_ID = '\u0000teammate-chats'

const NO_CHATS: BotChatTreeChat[] = []

/** A Home nobody has written in, or not made yet. */
function isEmptyHome(chat: BotChatTreeChat): boolean {
  return (
    botHomePlaceholderAccount(chat.chatId) !== null ||
    (chat.homeOf !== undefined &&
      chat.preview === undefined &&
      chat.live === 'idle' &&
      chat.runningTotal + chat.finishedTotal === 0)
  )
}

/** The owner's own chats, and the listed ones of the people the bot is shared with now, newest first.
 *  A teammate's copy has no share list and a removed person is not on it, so neither splits anything. */
export function splitBotTeammateChats(
  bot: Pick<Bot, 'shares' | 'shareViewer'>,
  chats: readonly BotChatTreeChat[],
  t: BotChatTranslate
): { own: readonly BotChatTreeChat[]; teammates: BotChatTreeChat[] } {
  // By display name alone, never email.
  const names = new Map(
    (bot.shareViewer ? [] : (bot.shares ?? [])).flatMap((share) =>
      share.kind === 'account' && botShareUsable(share)
        ? [
            [
              share.accountId,
              share.name?.trim() || t('bots.teamShare.teammate', 'Teammate')
            ] as const
          ]
        : []
    )
  )
  if (names.size === 0) {
    return { own: chats, teammates: NO_CHATS }
  }
  const own: BotChatTreeChat[] = []
  const teammates: BotChatTreeChat[] = []
  for (const chat of chats) {
    const name = chat.person ? names.get(chat.person.accountId) : undefined
    if (name === undefined) {
      own.push(chat)
    } else if (
      !chat.closed &&
      // Their threads and automation runs list as the owner's do: while open in a tab.
      (chat.origin === 'side' || chat.tab !== false) &&
      !isEmptyHome(chat)
    ) {
      teammates.push(teammateChatRow(chat, name, t))
    }
  }
  return { own, teammates: teammates.sort((a, b) => b.lastActiveAt - a.lastActiveAt) }
}

function teammateChatRow(
  chat: BotChatTreeChat,
  name: string,
  t: BotChatTranslate
): BotChatTreeChat {
  return {
    ...chat,
    sharedWith: name,
    ...(chat.homeOf === undefined
      ? {}
      : { homeOf: name, title: t('bots.chats.personHome', '{{name}}’s Home', { name }) }),
    // It is theirs to read and answer.
    unread: false,
    live: chat.live === 'needs-you' ? 'idle' : chat.live
  }
}

/** A chat row's trailing text as its owner reads it: a teammate's workers wait on them, so only the
 *  owner's own under a teammate's chat still count as waiting. */
export function ownerChatTrailing(
  chat: BotChatTreeChat,
  trailing: BotSidebarChatTrailing | null
): BotSidebarChatTrailing | null {
  if (chat.sharedWith === undefined || trailing?.kind !== 'summary') {
    return trailing
  }
  const theirs = chat.running.filter(
    (worker) => worker.state === 'needs-you' && worker.whose !== 'owner'
  ).length
  const counts = { ...trailing.counts, waiting: Math.max(0, trailing.counts.waiting - theirs) }
  if (counts.waiting + counts.running > 0) {
    return { kind: 'summary', counts }
  }
  return chat.lastActiveAt > 0 ? { kind: 'time', at: chat.lastActiveAt } : null
}

/** The teammates' chats shown after `steps` of "Show more" (one `keep` picks stays past the cap), the
 *  ids of those left behind it, and how many the next step adds. */
export function pageBotTeammateChats(
  teammates: readonly BotChatTreeChat[],
  steps: number,
  keep: (chat: BotChatTreeChat) => boolean = () => false
): { shown: BotChatTreeChat[]; pagedOut: ReadonlySet<string>; more: number } {
  const page = (taken: number): BotChatTreeChat[] =>
    visibleWithOverflow(teammates, TEAMMATE_CHATS_SHOWN + taken * CHAT_TREE_CAPS.step, keep).visible
  const shown = page(steps)
  const pagedOut = new Set(teammates.map((chat) => chat.chatId))
  shown.forEach((chat) => pagedOut.delete(chat.chatId))
  return { shown, pagedOut, more: page(steps + 1).length - shown.length }
}
