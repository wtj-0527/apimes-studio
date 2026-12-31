// One open chat file's edits on the phone: each save names the text it started from, and nothing typed is
// given up before the chat's computer has it.
import { errorMessage } from '../../../../src/shared/errors/error-message'
import type {
  ChatFileSaveResult,
  ChatFileWriter
} from '../../../../src/shared/chat-files/chat-file-edit'
import { createListenerSet } from '../../../../src/shared/collections/listener-set'
import { getWrittenContentDiskSignature } from '../../../../src/shared/file-write/disk-baseline-signature'

export type MobileChatFileSaveStatus =
  | { state: 'saving' }
  | { state: 'saved'; merged?: ChatFileWriter }
  | { state: 'offline' }
  | { state: 'failed'; reason: 'disk' | 'access' | 'other' }
  | { state: 'conflict'; by: ChatFileWriter }
  | { state: 'deleted' }

export type MobileChatFileDraft = {
  content: string
  baseHash: string
  sentHash?: string | undefined
}

type Save = (request: {
  content: string
  /** Signature of the text these edits started from. */
  base?: string
  overwrite?: boolean
  aside?: boolean
}) => Promise<ChatFileSaveResult>

type State = {
  text: string
  /** Until the chat is known to hold exactly `text`. */
  unsaved: boolean
  status: MobileChatFileSaveStatus | null
}

const PAUSE_MS = 1_000
const RETRY_MS = 30_000

export type MobileChatFileEditing = ReturnType<typeof createMobileChatFileEditing>

export function createMobileChatFileEditing({
  hostText,
  draft,
  save,
  connected,
  keepDraft,
  onSaved
}: {
  hostText: string
  /** Edits this phone still held for the file, whatever version they started from. */
  draft: MobileChatFileDraft | null
  save: Save
  connected: () => boolean
  keepDraft: (draft: MobileChatFileDraft | null) => void
  onSaved: (revision: number) => void
}) {
  const listeners = createListenerSet()
  let savedText = hostText
  let base = getWrittenContentDiskSignature(hostText)
  let state: State = { text: hostText, unsaved: false, status: null }
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | null = null
  let saves = 0
  let savedRevision = 0
  // Sent and not answered yet, or never: the chat may hold this text or the one before it.
  let unanswered: { content: string; base: string } | null = null

  const show = (next: Partial<State>): void => {
    const text = next.text ?? state.text
    state = { ...state, ...next, unsaved: text !== savedText || unanswered !== null }
    listeners.notify()
  }
  const holdDraft = (): void =>
    keepDraft(
      state.unsaved
        ? {
            content: state.text,
            baseHash: base,
            ...(unanswered ? { sentHash: getWrittenContentDiskSignature(unanswered.content) } : {})
          }
        : null
    )
  const settle = (text: string, next: Partial<State>): void => {
    savedText = text
    base = getWrittenContentDiskSignature(text)
    unanswered = null
    show(next)
    holdDraft()
  }
  const waitsForPerson = (): boolean =>
    state.status?.state === 'conflict' || state.status?.state === 'deleted'

  const answered = (next: MobileChatFileSaveStatus): void => {
    unanswered = null
    show({ status: next })
    holdDraft()
  }
  const attempt = async (overwrite: boolean): Promise<void> => {
    if (!connected()) {
      show({ status: { state: 'offline' } })
      return
    }
    // A save whose answer was lost goes again first, so what follows starts from what the chat holds.
    const repeated = unanswered !== null
    const sent = unanswered ?? { content: state.text, base }
    unanswered = sent
    show({ status: { state: 'saving' } })
    holdDraft()
    let result: ChatFileSaveResult
    try {
      result = await save({ ...sent, ...(overwrite ? { overwrite } : {}) })
    } catch (error) {
      const failure = connected() ? saveFailure(error) : ({ state: 'offline' } as const)
      if (repeated && failure.state !== 'offline') {
        // The host can't take that text at all; the current one may do.
        unanswered = null
        return attempt(overwrite)
      }
      show({ status: failure })
      if (connected()) {
        schedule(RETRY_MS)
      }
      return
    }
    switch (result.status) {
      case 'saved': {
        const { merged, revision } = result
        saves += 1
        savedRevision = revision
        const status = { state: 'saved' as const, ...(merged ? { merged: merged.by } : {}) }
        // Words typed meanwhile never saw the merge; the host merges them in turn from what was sent.
        if (merged && state.text === sent.content) {
          settle(merged.content, { text: merged.content, status })
        } else {
          settle(sent.content, { status })
        }
        onSaved(revision)
        return
      }
      case 'conflict':
        answered({ state: 'conflict', by: result.by })
        return
      case 'missing':
        answered({ state: 'deleted' })
        return
      case 'not-utf8':
        answered({ state: 'failed', reason: 'other' })
    }
  }

  const runSave = async (overwrite = false): Promise<void> => {
    clearTimeout(timer)
    while (running) {
      await running
    }
    if (!overwrite && (waitsForPerson() || !state.unsaved)) {
      if (!waitsForPerson() && state.status?.state !== 'saved') {
        show({ status: null })
      }
      return
    }
    running = attempt(overwrite).finally(() => {
      running = null
    })
    await running
    if (newerText()) {
      schedule()
    }
  }
  const newerText = (): boolean => state.status?.state === 'saved' && state.unsaved
  const schedule = (delay = PAUSE_MS): void => {
    clearTimeout(timer)
    timer = setTimeout(() => void runSave(), delay)
  }

  if (draft && draft.content !== hostText) {
    base = draft.sentHash === base ? base : draft.baseHash
    show({ text: draft.content })
    schedule()
  } else if (draft) {
    // They had reached the host before the page went away.
    keepDraft(null)
  }

  return {
    subscribe: listeners.subscribe,
    read: (): State => state,
    /** How many saves the chat has taken. */
    saves: (): number => saves,
    /** The version the last of them made. */
    savedRevision: (): number => savedRevision,
    edit: (text: string): void => {
      if (text === state.text) {
        return
      }
      show({ text })
      holdDraft()
      if (!waitsForPerson()) {
        schedule()
      }
    },
    /** Saves now what is waiting, and what is typed meanwhile: before leaving, sending, or once the
     *  connection is back. */
    flush: async (): Promise<void> => {
      do {
        await runSave()
      } while (newerText())
    },
    /** Puts this phone's text in the chat, over a newer one or where the file was deleted. */
    saveMine: (): Promise<void> => runSave(true),
    /** Shows the chat's text once this phone's is safe among the file's versions. */
    takeLatest: async (readLatest: () => Promise<string>): Promise<'taken' | 'kept' | 'failed'> => {
      const mine = state.text
      try {
        if (state.unsaved) {
          await save({ content: mine, aside: true })
        }
        const latest = await readLatest()
        // Typed while it was kept: those words are nowhere else yet.
        if (state.text !== mine) {
          return 'kept'
        }
        settle(latest, { text: latest, status: null })
        return 'taken'
      } catch {
        return 'failed'
      }
    },
    /** The chat's text moved on; edits here go on from the text they started from. */
    hostChanged: (latest: string): void => {
      if (!state.unsaved && !running) {
        settle(latest, { text: latest, status: null })
      }
    },
    /** The draft stays kept; only the waiting timer goes. */
    dispose: (): void => clearTimeout(timer)
  }
}

function saveFailure(error: unknown): MobileChatFileSaveStatus {
  const message = errorMessage(error)
  if (
    /offline|disconnect|not connected|timed? ?out|connection (closed|lost|changed)|unreachable/i.test(
      message
    )
  ) {
    return { state: 'offline' }
  }
  return {
    state: 'failed',
    reason: /ENOSPC|EDQUOT|disk (space|full)|no space/i.test(message)
      ? 'disk'
      : /EACCES|EPERM|EROFS|permission|access denied/i.test(message)
        ? 'access'
        : 'other'
  }
}
