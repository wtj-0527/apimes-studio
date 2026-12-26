import { join } from 'node:path'
import { asRecord } from '../../../ai-vault/parsing/session-record-fields'
import { readCodexLocalHistory } from '../../../native-chat/transcript-history/codex/codex-local-history'

type Item = Record<string, unknown>
type Turn = { items: Item[]; bytes: number; trimmed: boolean }

function emptyTurn(): Turn {
  return { items: [], bytes: 0, trimmed: false }
}

// A history resume can send the entire input before Codex checks auto-compaction.
// Budget one byte per token and reserve half the window for instructions, tools and the new turn.
function replayBudget(config: Item): number {
  const limits = [config.model_context_window, config.model_auto_compact_token_limit].filter(
    (n): n is number => typeof n === 'number' && n > 0
  )
  return Math.floor(Math.min(128 * 1024, ...limits) / 2)
}

function portable(item: Item): Item | null {
  if (
    item.type === 'reasoning' ||
    item.type === 'compaction' ||
    item.type === 'context_compaction' ||
    item.type === 'compaction_trigger'
  ) {
    return null
  }
  const copy = { ...item }
  delete copy.encrypted_content
  return copy
}

function isMessage(item: Item): boolean {
  return item.type === 'message' && (item.role === 'user' || item.role === 'assistant')
}

function completeTurn(turn: Turn): Item[] {
  const pending = new Set<unknown>()
  for (const item of turn.items) {
    if (
      ['function_call', 'custom_tool_call', 'tool_search_call', 'local_shell_call'].includes(
        String(item.type)
      )
    ) {
      if (!item.call_id || pending.has(item.call_id)) {
        return turn.items.filter(isMessage)
      }
      pending.add(item.call_id)
    } else if (
      ['function_call_output', 'custom_tool_call_output', 'tool_search_output'].includes(
        String(item.type)
      ) &&
      !pending.delete(item.call_id)
    ) {
      return turn.items.filter(isMessage)
    }
  }
  return pending.size ? turn.items.filter(isMessage) : turn.items
}

export async function portableHistory(
  home: string,
  path: string,
  id: string,
  config: Item,
  signal?: AbortSignal
) {
  const budget = replayBudget(config)
  const turns: Turn[] = []
  let current = emptyTurn()
  let bytes = 0
  let replay = false
  let verified = false
  let summary: Item | undefined

  function append(raw: Item) {
    const item = portable(raw)
    if (!item || raw.encrypted_content) {
      replay = true
    }
    if (!item) {
      return
    }
    if (current.bytes > budget || (current.trimmed && !isMessage(item))) {
      return
    }
    const size = Buffer.byteLength(JSON.stringify(item)) + 1
    if (current.bytes + size > budget) {
      current.trimmed = replay = true
      current.items = current.items.filter(isMessage)
      current.bytes = Buffer.byteLength(JSON.stringify(current.items))
      if (!isMessage(item)) {
        return
      }
    }
    if (current.bytes + size > budget) {
      current.items = []
      current.bytes = budget + 1
      return
    }
    current.items.push(item)
    current.bytes += size
  }

  function finish() {
    turns.push(current)
    bytes += current.bytes
    current = emptyTurn()
    while (bytes > budget && turns.length > 1) {
      replay = true
      bytes -= turns.shift()!.bytes
    }
  }

  await readCodexLocalHistory({
    filePath: path,
    roots: [join(home, 'sessions')],
    visit: () => {},
    visitRecord: ({ record, selected }) => {
      signal?.throwIfAborted()
      const payload = asRecord(record?.payload)
      if (!record || !payload) {
        throw new Error('Invalid Codex history record')
      }
      if (selected && record.type === 'session_meta') {
        verified = payload.id === id
      }
      if (record.type === 'response_item') {
        append(payload)
      }
      if (record.type === 'event_msg' && payload.type === 'task_started') {
        finish()
      }
      if (record.type === 'event_msg' && payload.type === 'thread_rolled_back') {
        const count = Number(payload.num_turns)
        if (!Number.isSafeInteger(count) || count < 1 || count > turns.length) {
          throw new Error('Invalid Codex rollback')
        }
        for (let i = 0; i < count; i++) {
          current = turns.pop()!
          bytes -= current.bytes
        }
      }
      if (record.type === 'compacted') {
        replay = true
        const replacement = Array.isArray(payload.replacement_history)
          ? payload.replacement_history.map(asRecord)
          : []
        if (
          replacement.length &&
          replacement.every((item) => item && portable(item) && !item.encrypted_content)
        ) {
          turns.length = bytes = 0
          current = emptyTurn()
          summary = undefined
          for (const item of replacement) {
            append(item!)
          }
        } else {
          const text = typeof payload.message === 'string' ? payload.message.trim() : ''
          summary =
            text && Buffer.byteLength(text) < budget / 2
              ? { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }
              : undefined
          if (summary) {
            turns.length = bytes = 0
            current = emptyTurn()
          }
        }
      }
    }
  })
  if (!verified) {
    throw new Error('Mismatched Codex history')
  }
  finish()
  if (
    !replay &&
    turns.some((turn) => turn.items.length) &&
    turns.every((turn) => completeTurn(turn) === turn.items)
  ) {
    return null
  }
  const history = turns.flatMap(completeTurn)
  if (summary && Buffer.byteLength(JSON.stringify([summary, ...history])) <= budget) {
    history.unshift(summary)
  }
  if (!history.some(isMessage) || bytes > budget) {
    throw new Error('No usable Codex history fits the selected model')
  }
  return history
}
