// APIMes fork layer (docs/apimes/FORK.md): the CLI rebrands what it prints, but an item's words are
// the owner's and bots', so "清理 Orca 残留" must read back as written.
import { verbatim } from '../../shared/branding/apimes-brand'
import type { BotItem, BotItemEvent, BotItemLinkView } from '../../shared/bots/items/bot-items'
import type { BotItemsView } from './bot-item-cli-status'

function asWritten(text: string): string
function asWritten(text: string | null): string | null
function asWritten(text: string | null): string | null {
  return text === null ? null : verbatim(text)
}

function linkAsWritten(link: BotItemLinkView): BotItemLinkView {
  if (link.kind !== 'dispatch') {
    return link.kind === 'automation' ? { ...link, name: asWritten(link.name) } : link
  }
  return {
    ...link,
    title: asWritten(link.title),
    report: link.report
      ? { subject: asWritten(link.report.subject), body: asWritten(link.report.body) }
      : null
  }
}

function itemAsWritten(item: BotItem): BotItem {
  return {
    ...item,
    title: asWritten(item.title),
    description: asWritten(item.description),
    doneMeans: asWritten(item.doneMeans),
    closeNote: asWritten(item.closeNote),
    ...(item.waitingAsk !== undefined ? { waitingAsk: asWritten(item.waitingAsk) } : {}),
    chat: { ...item.chat, title: asWritten(item.chat.title) },
    question: item.question
      ? {
          ...item.question,
          text: asWritten(item.question.text),
          ...(item.question.gist !== undefined ? { gist: asWritten(item.question.gist) } : {})
        }
      : null,
    wait: item.wait ? { ...item.wait, text: asWritten(item.wait.text) } : null,
    links: item.links.map(linkAsWritten)
  }
}

const EVENT_TEXT_FIELDS = ['title', 'text', 'note'] as const

function eventAsWritten(event: BotItemEvent): BotItemEvent {
  const data = { ...event.data }
  for (const field of EVENT_TEXT_FIELDS) {
    if (typeof data[field] === 'string') {
      data[field] = verbatim(data[field])
    }
  }
  return { ...event, data }
}

/** A bots.items result with what people and bots wrote marked to print as written. */
export function botItemsViewAsWritten<T extends BotItemsView>(view: T): T {
  return {
    ...view,
    ...(view.item ? { item: itemAsWritten(view.item) } : {}),
    ...(view.items ? { items: view.items.map(itemAsWritten) } : {}),
    ...(view.events ? { events: view.events.map(eventAsWritten) } : {})
  }
}
