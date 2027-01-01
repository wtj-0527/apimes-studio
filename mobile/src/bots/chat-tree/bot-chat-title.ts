import type { BotChatTreeChat } from '../../../../src/shared/bots/chat-tree/bot-chat-tree'
import {
  BOT_OWNER_FALLBACK_NAME,
  personHomeName
} from '../../../../src/shared/bots/chats/bot-home-of'
import {
  shownOwnerName,
  shownTeammateName
} from '../../../../src/shared/bots/sharing/shared-person-name'
import type { Translate } from '../../i18n/mobile-i18n'

/** A chat's name on screen: a Home's default name in the reader's language, any given name as it is. */
export function shownBotChatTitle(
  chat: Pick<BotChatTreeChat, 'origin' | 'title' | 'homeOf' | 'chatId'>,
  t: Translate,
  ownerHomeSessionId?: string
): string {
  if (chat.origin === 'home') {
    return t('bots.chats.home', 'Home Chat')
  }
  const person =
    chat.chatId === ownerHomeSessionId && chat.title === personHomeName(BOT_OWNER_FALLBACK_NAME)
      ? BOT_OWNER_FALLBACK_NAME
      : chat.homeOf
  return person !== undefined && chat.title === personHomeName(person)
    ? shownPersonHome(person, t)
    : chat.title || t('bots.chats.untitled', 'New chat')
}

/** Another person by name; the word a host fills in for one without reads in the reader's language. */
export function shownPersonHome(name: string, t: Translate) {
  const person =
    name === BOT_OWNER_FALLBACK_NAME ? shownOwnerName(name, t) : shownTeammateName(name, t)
  return t('bots.chats.personHome', '{{name}}’s Home', { name: person })
}
