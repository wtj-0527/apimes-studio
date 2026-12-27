// An answer to a bot's question, from its card's buttons or the message box. It names the question, and
// the item is read again first, so words meant for one question never answer another.
import {
  BOTS_ITEM_COMMENT_QUESTION_ID_RUNTIME_CAPABILITY,
  BOTS_ITEM_COMMENT_REQUEST_ID_RUNTIME_CAPABILITY,
  BOTS_ITEM_COMMENT_SKILLS_RUNTIME_CAPABILITY
} from '../../../../../../src/shared/bot-runtime-capabilities'
import type { BotItemCommentSkill } from '../../../../../../src/shared/bots/items/bot-items'
import { botItemCommentEventId, commentOnBotItem } from '../../../../bots/items/bot-item-operations'
import { botItemWriteFailure } from '../../../../bots/items/use-bot-item-moves'
import type { Translate } from '../../../../i18n/mobile-i18n'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import { useOptionalRouteCapability } from '../../../../worktree/execution-hosts/use-route-capability'
import { mobileBotQuestionState } from './mobile-bot-question-state'
import { rereadMobileBotQuestion, settleMobileBotQuestion } from './mobile-bot-question-reads'

export type MobileBotQuestionTarget = { hostKey: string; uid: string; questionId: string }

/** The chat an answer was given in: the one that asked, or the item's own chat, which shows the ask too. */
export type MobileBotQuestionPlace = 'asking-chat' | 'item-chat'

/** Null where the host can't take an answer by its question: it goes through the item's page. */
export function useMobileBotQuestionSupport(): { requestIds: boolean; skills: boolean } | null {
  const questionIds = useOptionalRouteCapability(BOTS_ITEM_COMMENT_QUESTION_ID_RUNTIME_CAPABILITY)
  const requestIds = useOptionalRouteCapability(BOTS_ITEM_COMMENT_REQUEST_ID_RUNTIME_CAPABILITY)
  const skills = useOptionalRouteCapability(BOTS_ITEM_COMMENT_SKILLS_RUNTIME_CAPABILITY)
  return questionIds ? { requestIds, skills } : null
}

const ITEM_CHAT = 'item-chat:'

/** Names the send and where it was made, which the host keeps on the answer. */
export const mobileBotQuestionRequestId = (
  questionId: string,
  once: string,
  place: MobileBotQuestionPlace
): string => `chat-question:${questionId}:${place === 'item-chat' ? ITEM_CHAT : ''}${once}`

/** The chat an answer was given in; null for one given elsewhere (the item's page, the desktop, Slack). */
export function mobileBotQuestionAnsweredIn(
  questionId: string,
  requestId: string | null
): MobileBotQuestionPlace | null {
  const sent = `chat-question:${questionId}:`
  if (!requestId?.startsWith(sent)) {
    return null
  }
  // Older phones named no chat: the asking one, which acts on the answer, shows it.
  return requestId.startsWith(ITEM_CHAT, sent.length) ? 'item-chat' : 'asking-chat'
}

/** What went wrong, or null once the host took it. */

export async function sendMobileBotQuestionAnswer({
  client,
  target: { hostKey, uid, questionId },
  place,
  text,
  skills,
  once,
  again = false,
  requestIds,
  hostName,
  t
}: {
  client: RpcClient | null
  target: MobileBotQuestionTarget
  place: MobileBotQuestionPlace
  text: string
  /** Skills picked in the message box, by the file the bot loads. */
  skills?: readonly BotItemCommentSkill[]
  /** A short name for the press, so sent again it is one answer; the host caps a request's id. */
  once: string
  /** The same press went before and wasn't confirmed. */
  again?: boolean
  requestIds: boolean
  hostName: string
  t: Translate
}): Promise<string | null> {
  if (!client) {
    return t('bots.items.write.offline', '{{host}} is offline.', { host: hostName })
  }
  const fresh = await rereadMobileBotQuestion(client, hostKey, uid, [questionId])
  if (!fresh || fresh === 'gone') {
    return t('chat.question.notSent', 'Couldn’t send your answer. Try again.')
  }
  const now = mobileBotQuestionState(questionId, fresh)
  const requestId = mobileBotQuestionRequestId(questionId, once, place)
  if (
    again &&
    now.kind === 'answered' &&
    now.answers.some((answer) =>
      requestIds ? answer.requestId === requestId : answer.text === text
    )
  ) {
    // It did arrive; only its reply was lost.
    return null
  }
  if (now.kind !== 'open') {
    return t('chat.question.movedOn', 'This question was already answered.')
  }
  const outcome = await commentOnBotItem(client, uid, text, {
    questionId,
    ...(skills?.length ? { skills } : {}),
    ...(requestIds ? { requestId } : {})
  })
  if (outcome.kind !== 'done') {
    return botItemWriteFailure(outcome, hostName, t)
  }
  const eventId = botItemCommentEventId(outcome)
  if (eventId) {
    settleMobileBotQuestion(hostKey, uid, fresh, eventId, {
      text,
      answers: questionId,
      ...(requestIds ? { requestId } : {})
    })
  }
  const reread = rereadMobileBotQuestion(client, hostKey, uid, [questionId]).catch(() => null)
  if (!eventId) {
    // The host named no answer, so its row can only draw one from the item.
    await reread
  }
  return null
}
