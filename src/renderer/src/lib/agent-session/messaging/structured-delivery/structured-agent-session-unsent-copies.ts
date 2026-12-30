// A message kept in the chat as not sent lives in memory; a crash skips the unload that returns it to
// the composer, so each has a saved copy until it is sent again, returned or dropped.
import { isAdmissibleAgentJournalMessageBody } from '#shared/agent-session/journal/agent-session-journal-schemas'
import type { AgentJournalMessageItem } from '#shared/agent-session/journal/agent-session-journal-types'
import { orcaIdPrefix } from '#shared/branding/apimes-machine-names'
import { createNonSecureContextUuid } from '#shared/identifiers/non-secure-context-uuid'
import { isRecord } from '#shared/validation/record'
import {
  findStructuredAgentSessionPendingSend,
  type StructuredAgentSessionPendingSend
} from '@/lib/agent-session/messaging/structured-agent-session-pending-sends'
import { handBackStructuredAgentSessionMessage } from './structured-agent-session-message-hand-back'

const PREFIX = `${orcaIdPrefix()}desktopUnsentMessages:v1:`
// This window, whose lock is held for as long as it runs: its copies are still in its own chat.
const RUN = `${PREFIX}run:${createNonSecureContextUuid()}`

type UnsentCopy = {
  clientMessageId: string
  body: AgentJournalMessageItem
  imageConnectionIds?: (string | null)[]
  run: string
}

const keyOf = (sessionId: string): string => `${PREFIX}${encodeURIComponent(sessionId)}`

function parseCopy(value: unknown): UnsentCopy[] {
  if (
    !isRecord(value) ||
    typeof value.clientMessageId !== 'string' ||
    typeof value.run !== 'string' ||
    !isAdmissibleAgentJournalMessageBody(value.body)
  ) {
    return []
  }
  const { clientMessageId, run, body, imageConnectionIds } = value
  return [
    {
      clientMessageId,
      run,
      body,
      ...(Array.isArray(imageConnectionIds)
        ? {
            imageConnectionIds: imageConnectionIds.map((id) => (typeof id === 'string' ? id : null))
          }
        : {})
    }
  ]
}

function readCopies(sessionId: string): UnsentCopy[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(keyOf(sessionId)) ?? '[]')
    return Array.isArray(saved) ? saved.flatMap(parseCopy) : []
  } catch {
    return []
  }
}

function writeCopies(sessionId: string, copies: readonly UnsentCopy[]): void {
  try {
    if (copies.length > 0) {
      localStorage.setItem(keyOf(sessionId), JSON.stringify(copies))
    } else {
      localStorage.removeItem(keyOf(sessionId))
    }
  } catch (error) {
    console.warn('[native-chat-send] an unsent message could not be saved', error)
  }
}

let holdingLock = false

function holdRunLock(): void {
  if (!holdingLock && typeof navigator !== 'undefined' && navigator.locks) {
    holdingLock = true
    void navigator.locks.request(RUN, () => new Promise<never>(() => {}))
  }
}

export function saveUnsentCopy(entry: StructuredAgentSessionPendingSend): void {
  holdRunLock()
  const { sessionId, clientMessageId, body, imageConnectionIds } = entry
  writeCopies(sessionId, [
    ...readCopies(sessionId).filter((copy) => copy.clientMessageId !== clientMessageId),
    {
      clientMessageId,
      body,
      run: RUN,
      ...(imageConnectionIds ? { imageConnectionIds: [...imageConnectionIds] } : {})
    }
  ])
}

export function forgetUnsentCopy(sessionId: string, clientMessageId: string): void {
  const copies = readCopies(sessionId)
  const kept = copies.filter((copy) => copy.clientMessageId !== clientMessageId)
  if (kept.length !== copies.length) {
    writeCopies(sessionId, kept)
  }
}

/** Returns to the chat's composer what a window that crashed kept there as not sent. */
export async function recoverUnsentCopies(sessionId: string): Promise<void> {
  if (readCopies(sessionId).length === 0) {
    return
  }
  const locks = typeof navigator === 'undefined' ? undefined : await navigator.locks?.query()
  const running = new Set(locks?.held?.map((lock) => lock.name))
  for (const { clientMessageId, body, imageConnectionIds, run } of readCopies(sessionId)) {
    const stillShown =
      run === RUN
        ? findStructuredAgentSessionPendingSend(sessionId, clientMessageId) !== undefined
        : running.has(run)
    if (
      !stillShown &&
      handBackStructuredAgentSessionMessage(sessionId, clientMessageId, body, imageConnectionIds)
    ) {
      forgetUnsentCopy(sessionId, clientMessageId)
    }
  }
}
