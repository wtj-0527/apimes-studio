// One open chat file's edits on the phone: each save names the text it started from, and nothing typed is
// given up before the chat's computer has it.
import { errorMessage } from '../../../../src/shared/errors/error-message'
import {
  isChatFileNoOriginalError,
  type ChatFileSaveResult,
  type ChatFileWriter
} from '../../../../src/shared/chat-files/chat-file-edit'
import { createListenerSet } from '../../../../src/shared/collections/listener-set'
import { getWrittenContentDiskSignature } from '../../../../src/shared/file-write/disk-baseline-signature'

export type MobileChatFileSaveStatus =
  | { state: 'saving' }
  | { state: 'saved'; merged?: ChatFileWriter }
  | { state: 'offline' }
  | { state: 'failed'; reason: 'disk' | 'access' | 'original' | 'other' }
  | { state: 'conflict'; by: ChatFileWriter }
  | { state: 'deleted' }

export type MobileChatFileDraft = {
  content: string
  baseHash: string
  sentHash?: string | undefined
  unresolved?: true | undefined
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
  let unanswered: { content: string; base?: string } | null = null
  // The chat holds something else than these edits started from, until the person picks or it has theirs.
  let unresolved: Extract<MobileChatFileSaveStatus, { state: 'conflict' | 'deleted' }> | null = null

  const show = (next: Partial<State>): void => {
    const text = next.text ?? state.text
    state = {
      ...state,
      ...next,
      unsaved: text !== savedText || unanswered !== null || unresolved !== null
    }
    listeners.notify()
  }
  const holdDraft = (): void =>
    keepDraft(
      state.unsaved
        ? {
            content: state.text,
            baseHash: base,
            ...(unanswered ? { sentHash: getWrittenContentDiskSignature(unanswered.content) } : {}),
            ...(unresolved ? { unresolved: true as const } : {})
          }
        : null
    )
  const settle = (text: string, next: Partial<State>): void => {
    savedText = text
    base = getWrittenContentDiskSignature(text)
    unanswered = null
    unresolved = null
    show(next)
    holdDraft()
  }
  const waitsForPerson = (): boolean => unresolved !== null && unanswered === null

  const answered = (next: MobileChatFileSaveStatus): void => {
    unanswered = null
    show({ status: next })
    holdDraft()
  }
  const refused = (next: NonNullable<typeof unresolved>): void => {
    unresolved = next
    answered(next)
  }
  const attempt = async (overwrite: boolean): Promise<void> => {
    if (!connected()) {
      // A choice still to be made stays on the screen.
      show({ status: waitsForPerson() ? unresolved : { state: 'offline' } })
      return
    }
    // A save whose answer was lost goes again first, so what follows starts from what the chat holds.
    const repeated = unanswered !== null
    // One put over the chat's text goes again without a base: only the person may do that twice.
    const sent = overwrite ? { content: state.text } : (unanswered ?? { content: state.text, base })
    unanswered = sent
    show({ status: { state: 'saving' } })
    holdDraft()
    let result: ChatFileSaveResult
    try {
      result = await save({ ...sent, ...(overwrite ? { overwrite } : {}) })
    } catch (error) {
      const failure = connected() ? saveFailure(error) : ({ state: 'offline' } as const)
      // The host never takes such a text, so the one before it stays; the current one may do.
      const neverTaken =
        tooLarge(error) || (!repeated && failure.state === 'failed' && refusedUnread(error))
      if (neverTaken) {
        unanswered = null
        if (!overwrite && unresolved === null && state.text !== sent.content) {
          show({ status: null })
          holdDraft()
          return state.unsaved ? attempt(false) : undefined
        }
      }
      show({ status: failure })
      holdDraft()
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
        refused({ state: 'conflict', by: result.by })
        return
      case 'missing':
        refused({ state: 'deleted' })
        return
      case 'not-utf8':
        // Said only while the chat still holds the text the save started from.
        if (state.text === savedText) {
          settle(savedText, { status: null })
        } else {
          answered({ state: 'failed', reason: 'other' })
        }
    }
  }

  const runSave = async (overwrite = false): Promise<void> => {
    clearTimeout(timer)
    while (running) {
      await running
    }
    if (!overwrite && waitsForPerson()) {
      if (state.status !== unresolved) {
        show({ status: unresolved })
      }
      return
    }
    if (!overwrite && !state.unsaved) {
      if (state.status?.state !== 'saved') {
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
    const { sentHash, baseHash } = draft
    if (draft.unresolved && sentHash !== base) {
      // Who refused it wasn't kept, and the file is there again.
      unresolved = { state: 'conflict', by: { by: 'outside' } }
    } else if (sentHash !== base && baseHash !== base) {
      // From the text sent last, if the chat ever had it: what was undone since must not come back.
      base = sentHash ?? baseHash
    }
    show({ text: draft.content, status: unresolved })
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
        if (state.unsaved && (await save({ content: mine, aside: true })).status !== 'saved') {
          return 'failed'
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

const tooLarge = (error: unknown): boolean => /file_too_large/i.test(errorMessage(error))

/** Turned away before the file was touched. */
const refusedUnread = (error: unknown): boolean => {
  const message = errorMessage(error)
  return (
    isChatFileNoOriginalError(message) ||
    /unknown method|method_not_found|unauthorized|forbidden/i.test(message)
  )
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
    reason: isChatFileNoOriginalError(message)
      ? 'original'
      : /ENOSPC|EDQUOT|disk (space|full)|no space/i.test(message)
        ? 'disk'
        : /EACCES|EPERM|EROFS|permission|access denied|unauthorized|forbidden/i.test(message)
          ? 'access'
          : 'other'
  }
}
