// APIMes fork layer (docs/apimes/FORK.md): turns the host writes into a chat are saved with the
// openings older phones and computers know them by ("[Orca: …", "You are working inside Orca…").
// The agent gets them in this app's name, and what it echoes back is matched with what was saved.
import { isApimesForkActive } from './apimes-fork-mode'
import { applyApimesAgentBrand } from './apimes-brand'
import { CONNECTOR_PROMPT_NOTE } from '../connectors/connector-prompt-note'
import { BOT_CREATED_KICKOFF } from '../bot-created-kickoff'
import { TOOK_OVER_TURN_PREFIX } from '../native-chat/took-over-notice'
import { APIMES_STUDIO_DISPATCH_STATUS_PREAMBLE_PREFIX } from '../orchestration/workers/orca-dispatch-status-prompt'
import {
  AGENT_SESSION_RESTART_CONTINUATION_MESSAGE,
  AGENT_SESSION_RESTART_QUESTION_GUIDANCE,
  AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE
} from '../agent-session/lifecycle/stopping/agent-session-restart-continuation'
import type { AgentJournalMessageItem } from '../agent-session/journal/agent-session-journal-types'

const LINE_LABEL = '[Orca: '
const LINE_OPENINGS = [
  CONNECTOR_PROMPT_NOTE,
  BOT_CREATED_KICKOFF,
  TOOK_OVER_TURN_PREFIX,
  APIMES_STUDIO_DISPATCH_STATUS_PREAMBLE_PREFIX,
  AGENT_SESSION_RESTART_CONTINUATION_MESSAGE,
  AGENT_SESSION_RESTART_WORK_CONTINUATION_MESSAGE,
  AGENT_SESSION_RESTART_QUESTION_GUIDANCE,
  LINE_LABEL
]
const FENCE_OPEN = /^<{3,}$/

type Edit = { start: number; end: number; text: string }

let openings: { saved: string; named: string }[] | undefined

/** Openings to swap at line starts, never inside fenceQuotedText fences: those are others' words. */
function openingEdits(text: string, from: 'saved' | 'named', to: 'saved' | 'named'): Edit[] {
  openings ??= LINE_OPENINGS.map((saved) => ({ saved, named: applyApimesAgentBrand(saved) }))
  const lines = text.split('\n')
  const edits: Edit[] = []
  let at = 0
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const close = FENCE_OPEN.test(line) ? lines.indexOf('>'.repeat(line.length), index + 1) : -1
    if (close !== -1) {
      for (; index < close; index += 1) {
        at += lines[index].length + 1
      }
    } else {
      const opening = openings.find((each) => line.startsWith(each[from]))
      if (opening) {
        edits.push({ start: at, end: at + opening[from].length, text: opening[to] })
      }
    }
    at += lines[index].length + 1
  }
  return edits
}

function applyEdits(text: string, edits: readonly Edit[]): string {
  let out = ''
  let cursor = 0
  for (const edit of edits) {
    out += text.slice(cursor, edit.start) + edit.text
    cursor = edit.end
  }
  return out + text.slice(cursor)
}

/** Host-written text, or an agent's echo of it, as chats save it. */
export function hostTurnTextAsSaved(text: string): string {
  return isApimesForkActive() ? applyEdits(text, openingEdits(text, 'named', 'saved')) : text
}

/** A saved message as its agent reads it: only what the host wrote is renamed, and its `quoted`
 *  spans move with the words. */
export function hostTurnForAgent(body: AgentJournalMessageItem): AgentJournalMessageItem {
  const hostWritten =
    body.from !== undefined || (body.origin !== undefined && body.origin !== 'automation-run')
  if (!hostWritten || !isApimesForkActive()) {
    return body
  }
  // `quoted` counts along the text blocks joined by one line break.
  const moved: { from: number; by: number }[] = []
  let at = 0
  let changed = false
  const blocks = body.blocks.map((block) => {
    if (block.type !== 'text') {
      return block
    }
    // Mail keeps its writer's words; only a brief's own opening is the host's.
    const edits = openingEdits(block.text, 'saved', 'named').filter(
      (edit) => body.origin !== undefined || edit.start === 0
    )
    for (const edit of edits) {
      moved.push({ from: at + edit.end, by: edit.text.length - (edit.end - edit.start) })
    }
    at += block.text ? block.text.length + 1 : 0
    changed ||= edits.length > 0
    return edits.length > 0 ? { ...block, text: applyEdits(block.text, edits) } : block
  })
  if (!changed) {
    return body
  }
  const shift = (offset: number): number =>
    moved.reduce((sum, { from, by }) => (from <= offset ? sum + by : sum), offset)
  return {
    ...body,
    blocks,
    ...(body.quoted
      ? { quoted: body.quoted.map(([start, end]) => [shift(start), shift(end)] as const) }
      : {})
  }
}
