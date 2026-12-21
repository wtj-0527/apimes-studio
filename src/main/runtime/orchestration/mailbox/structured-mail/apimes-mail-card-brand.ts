// APIMes fork layer (docs/apimes/FORK.md): a mail card's text is the app's banner lines around each
// mail's subject, body and payload. The banner is rebranded; the fields of mail people and agents
// wrote are kept as written, and every field's range is moved to where it now sits.
import { applyApimesAgentBrandOutsideQuotes } from '../../../../../shared/branding/apimes-agent-text-brand'
import type {
  AgentMessageSource,
  OrchestrationMailContent
} from '../../../../../shared/agent-session/journal/agent-session-message-source'
import { orchestrationMailNotice } from '../../../../../shared/agent-session/journal/agent-session-message-source'
import type { AgentJournalMessageItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'

type Range = readonly [number, number]
type Field = {
  messageIndex: number
  name: keyof OrchestrationMailContent
  range: Range
  keep: boolean
}

function contentFields(
  from: AgentMessageSource | undefined,
  asWritten: ReadonlySet<string>
): Field[] {
  const notice = orchestrationMailNotice(from)
  if (!notice) {
    return []
  }
  return notice.messages.flatMap((message, messageIndex) => {
    const content = message.content
    if (!content) {
      return []
    }
    const keep = asWritten.has(message.messageId)
    return (['subject', 'body', 'payload'] as const).flatMap((name) => {
      const range = content[name]
      return range ? [{ messageIndex, name, range, keep }] : []
    })
  })
}

/** The card's canonical text block rebranded outside kept fields, and its source with moved ranges. */
export function brandMailCardText(
  card: AgentJournalMessageItem,
  blockIndex: number,
  asWritten: ReadonlySet<string>
): { text: string; from: AgentJournalMessageItem['from'] } {
  const block = card.blocks[blockIndex]
  const text = block?.type === 'text' ? block.text : ''
  const fields = contentFields(card.from, asWritten)
    .filter(({ range }) => range[0] <= range[1] && range[1] <= text.length)
    .sort((a, b) => a.range[0] - b.range[0])
  let out = ''
  let cursor = 0
  const moved = new Map<Field, Range>()
  for (const field of fields) {
    const [start, end] = field.range
    if (start < cursor) {
      continue
    }
    out += applyApimesAgentBrandOutsideQuotes(text.slice(cursor, start))
    const at = out.length
    const value = text.slice(start, end)
    out += field.keep ? value : applyApimesAgentBrandOutsideQuotes(value)
    moved.set(field, [at, out.length])
    cursor = end
  }
  out += applyApimesAgentBrandOutsideQuotes(text.slice(cursor))
  const notice = orchestrationMailNotice(card.from)
  if (!notice || moved.size === 0 || !card.from) {
    return { text: out, from: card.from }
  }
  const messages = notice.messages.map((message, messageIndex) => {
    const content = message.content
    if (!content) {
      return message
    }
    const at = (name: keyof OrchestrationMailContent, range: Range): Range =>
      [...moved].find(
        ([field]) => field.messageIndex === messageIndex && field.name === name
      )?.[1] ?? range
    return {
      ...message,
      content: {
        subject: at('subject', content.subject),
        ...(content.body ? { body: at('body', content.body) } : {}),
        ...(content.payload ? { payload: at('payload', content.payload) } : {})
      }
    }
  })
  return { text: out, from: { ...card.from, orchestration: { ...notice, messages } } }
}
