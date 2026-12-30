// The one judgement of whether a chat is a teammate's and how the owner's surfaces name them: every
// list, tab, drawer, search result and title bar on the desktop and the phone reads it here.
import type { Bot } from '../../bot-types'
import type { BotChatTranslate } from '../chat-tree/bot-chat-tree'
import type { BotOthersWork } from './bot-others-work'
import { botSharePersonName } from '../chats/bot-home-of'
import { botShareUsable } from './bot-team-shares'
import { shownTeammateName } from './shared-person-name'

type SharedBot = Pick<Bot, 'shares' | 'shareViewer'>

/** The people the bot is shared with now, by display name alone, never email. Empty on a teammate's
 *  copy, which has no share list; a removed person is not on it. */
export function teammateNames(bot: SharedBot, t: BotChatTranslate): ReadonlyMap<string, string> {
  return new Map(
    (bot.shareViewer ? [] : (bot.shares ?? [])).flatMap((share) =>
      share.kind === 'account' && botShareUsable(share)
        ? [[share.accountId, shownTeammateName(share.name, t)] as const]
        : []
    )
  )
}

/** Someone's name on the owner's surfaces: a person no longer on the share list is still not the owner,
 *  so their chats keep the mark under the plain word. Null once the bot is shared with nobody. */
export function teammateNameOf(
  bot: SharedBot,
  names: ReadonlyMap<string, string>,
  accountId: string,
  t: BotChatTranslate
): string | null {
  return names.size > 0
    ? (names.get(accountId) ?? shownTeammateName(botSharePersonName(bot, accountId), t))
    : null
}

/** The teammate a chat belongs to, named for the owner; null for the owner's own chat. */
export function teammateChatName(
  bot: SharedBot | null | undefined,
  others: BotOthersWork | undefined,
  paneKey: string,
  t: BotChatTranslate
): string | null {
  if (!bot || !others) {
    return null
  }
  if (!others.chatPeople) {
    // An older host says only that a chat is someone else's; its worker panes are no chat of theirs.
    return others.paneKeys.slice(0, others.chatIds.length).includes(paneKey) &&
      teammateNames(bot, t).size > 0
      ? t('bots.teamShare.teammate', 'Teammate')
      : null
  }
  const accountId = others.chatPeople[paneKey]
  return accountId === undefined ? null : teammateNameOf(bot, teammateNames(bot, t), accountId, t)
}
