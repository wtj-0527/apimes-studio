// What a bot's chat does with each row: item bookkeeping leaves it (the item page keeps it), an item
// the bot asked the owner about draws as its Needs you card, background updates (other agents' mail,
// worker reports and starts, automation runs and notices, terse cards) fold together, and the rest
// (the owner's words, the bot's turns, prompts, failures) draws as it always has and ends a fold.
// Mail carries no recipient, so no bot mail counts as addressed to the owner: it all folds.
import type { NativeChatMessage } from '../../native-chat-types'
import { isAgentOwnItemStatusNote } from '../../../bots/items/bot-item-note'
import { nativeChatBotNoteAskedItems } from './native-chat-bot-note-asks'
import {
  nativeChatBotCardOf,
  nativeChatBotMessageCardOf,
  type NativeChatBotCardKind
} from '../../bot-cards/native-chat-bot-card-kind'
import { nativeChatNoticeBlock } from '../notices/native-chat-notice'

export type NativeChatBotChatRowKind = 'hidden' | 'ask' | 'update' | 'kept'

/** Fold rule for every card kind: reports fold as updates; cards asking the owner to act stay. */
export const NATIVE_CHAT_BOT_CARD_ROW_KIND: Record<NativeChatBotCardKind, 'update' | 'kept'> = {
  memoryUpdated: 'update',
  toolAdded: 'update',
  importDone: 'update',
  botRequest: 'update',
  sentSessionRequest: 'update',
  sentFiles: 'kept',
  fileEdit: 'kept',
  connectorOffer: 'kept',
  importPlan: 'kept',
  googleSetup: 'kept',
  composioSetup: 'kept',
  createOffer: 'kept',
  webhook: 'kept'
}

/** What the bot's chat does with `message`, read from the row alone. A failed worker's mail is
 *  told by the chat's workers, which the fold reads itself. */
export function nativeChatBotChatRowKind(message: NativeChatMessage): NativeChatBotChatRowKind {
  const note = message.botItemNote
  if (note) {
    if (nativeChatBotNoteAskedItems(note).length > 0) {
      return 'ask'
    }
    return isAgentOwnItemStatusNote(note) ? 'update' : 'hidden'
  }
  if (message.queued || message.automationRunNotStarted) {
    return 'kept'
  }
  if (message.role === 'user') {
    if (message.from?.senders.some((sender) => sender.toConversation)) {
      return 'kept'
    }
    // Another agent's mail or Task, or an automation's run; never a person's words.
    return message.from !== undefined || message.automationRun !== undefined ? 'update' : 'kept'
  }
  if (message.agentStart || message.automationSaved || message.waitEnded) {
    return 'update'
  }
  const card = nativeChatBotMessageCardOf(message)
  if (card) {
    return NATIVE_CHAT_BOT_CARD_ROW_KIND[card.kind]
  }
  if (message.role !== 'system') {
    return 'kept'
  }
  const notice = nativeChatNoticeBlock(message.blocks)
  if (!notice || notice.failure) {
    return 'kept'
  }
  const noticeCard = nativeChatBotCardOf(notice)
  if (noticeCard) {
    // A refused/unsent request is a failure, so it stays on its own row.
    if (
      noticeCard.kind === 'botRequest' &&
      (!noticeCard.value.messageId || noticeCard.value.refusal)
    ) {
      return 'kept'
    }
    return NATIVE_CHAT_BOT_CARD_ROW_KIND[noticeCard.kind]
  }
  if (notice.botContext !== undefined || notice.tidyUp !== undefined) {
    return 'update'
  }
  // A run that couldn't finish is a failure, which stays on its own row.
  return notice.automationResult?.outcome === 'finished' ? 'update' : 'kept'
}
