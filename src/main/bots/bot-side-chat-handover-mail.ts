// The notice Home Chat gets when a side chat's (or a replaced Home Chat's) active work moves to it.
import { verbatim } from '../../shared/branding/apimes-brand'
import { appMailInOwnName } from '../../shared/orchestration/mailbox/mail-text-as-written'
import { clipTitle } from './runs/bot-side-chat-active-runs'
import type { BotItemRecord } from './items/bot-items-schema'

export type SideChatHandoverMailInput = {
  chatId: string
  chatTitle: string | null | undefined
  reason: 'deleted' | 'closed' | 'replaced'
  items: readonly Pick<BotItemRecord, 'number' | 'title' | 'status'>[]
  totalItems: number
  runCount: number
  workers: readonly { id: string; title: string | null }[]
  automations: readonly { id: string; name: string }[]
}

/** Written in the app's name; chat, item, worker and automation titles stay as people and bots wrote them. */
export function sideChatHandoverMail(input: SideChatHandoverMailInput): {
  subject: string
  body: string
} {
  const { chatId, chatTitle, reason, items, totalItems, runCount, workers, automations } = input
  const isRep = reason === 'replaced'
  const quoted = (text: string) => `"${verbatim(text)}"`
  const title = clipTitle(chatTitle)
  const label = title ? `${quoted(title)} (chat:${chatId})` : `chat:${chatId}`
  const extra = totalItems > items.length ? ` (+${totalItems - items.length} more)` : ''
  const fmtItem = (x: (typeof items)[number]) => {
    const itemTitle = clipTitle(x.title)
    return `#${x.number}${itemTitle ? ` ${quoted(itemTitle)}` : ''} (${x.status === 'working' ? 'in progress' : x.status.replace('_', ' ')})`
  }
  const fmtWorker = (w: { id: string; title: string | null }) =>
    w.title ? `dispatch:${w.id} (${quoted(w.title)})` : `dispatch:${w.id}`
  const wLine = workers.length
    ? `Active workers: ${workers.map(fmtWorker).join(', ')}.`
    : runCount
      ? `Handed over ${runCount} active ${runCount === 1 ? 'Run' : 'Runs'} with pending worker mail or questions.`
      : ''
  const lead = isRep
    ? `Your previous Home Chat (${label}) was replaced. Its active orchestration Runs, chat-bound waits and open incoming requests were handed over here.`
    : `Side chat ${label} was ${reason}. Orca handed its custody over to Home Chat, so worker reports, item mail, and linked waits now route here.`
  const aLine = automations.length
    ? `Active waits/automations routed here: ${automations.map((a) => quoted(clipTitle(a.name) ?? a.id)).join(', ')}.`
    : ''
  const iLine = items.length ? `Open items: ${items.map(fmtItem).join(', ')}${extra}.` : ''
  const subjectTitle = clipTitle(chatTitle, 50)
  // APIMes: in the app's name where it is written, so readers show it as stored (mail-text-as-written.ts).
  return appMailInOwnName({
    subject: isRep
      ? 'Inherited active work from replaced Home Chat'
      : `Side chat ${subjectTitle ? quoted(subjectTitle) : chatId.slice(0, 8)} ${reason === 'deleted' ? 'was deleted' : 'closed'}`,
    body: [lead, iLine, wLine, aLine].filter(Boolean).join('\n')
  })
}
