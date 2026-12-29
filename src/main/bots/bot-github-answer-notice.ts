// An answer to a GitHub issue that couldn't even be held (its issue can't be read): a Needs you
// item says why, with the words that didn't go.
import { brandAppSentences } from '#shared/branding/apimes-app-sentences'
import { BOT_ITEM_LIMITS } from '../../shared/bots/items/bot-items'
import type { HeldActionWriter } from './bot-held-action-words'
import type { BotItemsRemote } from './items/bot-items-ops'

export async function noticeUnsentAnswer(
  items: BotItemsRemote,
  writer: HeldActionWriter,
  { place, reason, text }: { place: string; reason: string; text: string },
  now = Date.now()
): Promise<void> {
  const { uid } = await items.add(
    {
      ownerBotId: writer.bot.id,
      chatId: writer.actor.chatId,
      source: writer.source,
      actsForAccounts: writer.actsForAccounts,
      title: `没能回复 ${place}`.slice(0, BOT_ITEM_LIMITS.title),
      status: 'planned',
      links: []
    },
    writer.actor,
    now
  )
  const comment = `**没有发出**：${brandAppSentences(reason)}\n\n没发出的回复：\n\n${text}`
  await items.set(
    uid,
    { status: 'needs_you', comment: comment.slice(0, BOT_ITEM_LIMITS.text) },
    writer.actor,
    now
  )
}
