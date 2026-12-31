// One open chat file's edits on the phone: each save names the text it started from, and nothing typed is
// given up before the chat's computer has it.
import {
  isChatFileNotRestorableError,
  type ChatFileSaveResult,
  type ChatFileSettledResult,
  type ChatFileWriter
} from '../../../../src/shared/chat-files/chat-file-edit'
import {
  chatFileAttemptUnanswered,
  chatFileUntouchedBy,
  newChatFileAttempts,
  sendChatFileAttempt,
  settleChatFileAttempts,
  type ChatFileAttempt,
  type ChatFileAttempts
} from '../../../../src/shared/chat-files/chat-file-attempt'
import { errorMessage } from '../../../../src/shared/errors/error-message'
import { createListenerSet } from '../../../../src/shared/collections/listener-set'
import { getWrittenContentDiskSignature } from '../../../../src/shared/file-write/disk-baseline-signature'
import { mobileChatFileFailure, type MobileChatFileFailure } from './mobile-chat-file-failure'

export type MobileChatFileSaveStatus =
  | { state: 'saving' }
  | { state: 'saved'; merged?: ChatFileWriter }
  | MobileChatFileFailure
  | { state: 'conflict'; by: ChatFileWriter }
  /** `unrestorable`: its disk can't put it back safely, so only a copy keeps the edits. */
  | { state: 'deleted'; unrestorable?: true }

export type MobileChatFileDraft = {
  content: string
  baseHash: string
  attempts?: ChatFileAttempts | undefined
  unresolved?: true | undefined
}

type Save = (request: {
  content: string
  /** Signature of the text these edits started from. */
  base?: string
  attempt: ChatFileAttempt
  overwrite?: boolean
  revive?: boolean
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

export const isOriginalLost = (status: MobileChatFileSaveStatus | null): boolean =>
  status?.state === 'failed' && status.reason === 'original'

export type MobileChatFileEditing = ReturnType<typeof createMobileChatFileEditing>

export function createMobileChatFileEditing({
  hostText,
  draft,
  save,
  era,
  connected,
  keepDraft,
  onSaved
}: {
  /** Null where the file couldn't be read and only this phone's edits are here. */
  hostText: string | null
  /** Edits this phone still held for the file, whatever version they started from. */
  draft: MobileChatFileDraft | null
  save: Save
  /** What the chat last said its saves must name. */
  era?: () => string | undefined
  connected: () => boolean
  keepDraft: (draft: MobileChatFileDraft | null) => void
  onSaved: (revision: number) => void
}) {
  const listeners = createListenerSet()
  const attempts: ChatFileAttempts = draft?.attempts ? { ...draft.attempts } : newChatFileAttempts()
  // The last text the chat was known to hold, which these edits started from; the text itself is null
  // after a restart that found the chat holding another.
  let savedText: string | null = hostText ?? ''
  let base = getWrittenContentDiskSignature(hostText ?? '')
  let state: State = { text: hostText ?? '', unsaved: false, status: null }
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<unknown> | null = null
  let saves = 0
  let savedRevision = 0
  // The chat holds something else than these edits started from, until the person picks or it has theirs.
  let unresolved: Extract<MobileChatFileSaveStatus, { state: 'conflict' | 'deleted' }> | null = null
  // Asked again after a restart: who changed it, or whether it is there at all, may be otherwise now.
  let askAgain = false

  /** The chat may hold a text sent from here, or not: only it can tell. */
  const unanswered = (): boolean => chatFileAttemptUnanswered(attempts)
  const show = (next: Partial<State>): void => {
    const text = next.text ?? state.text
    state = {
      ...state,
      ...next,
      unsaved: text !== savedText || unanswered() || unresolved !== null
    }
    listeners.notify()
  }
  const holdDraft = (): void =>
    keepDraft(
      state.unsaved
        ? {
            content: state.text,
            baseHash: base,
            attempts: { ...attempts },
            ...(unresolved ? { unresolved: true as const } : {})
          }
        : null
    )
  const settle = (text: string, next: Partial<State>): void => {
    savedText = text
    base = getWrittenContentDiskSignature(text)
    unresolved = null
    askAgain = false
    show(next)
    holdDraft()
  }
  const waitsForPerson = (): boolean => unresolved !== null && !unanswered() && !askAgain

  const send = (request: Omit<Parameters<Save>[0], 'attempt'>): Promise<ChatFileSettledResult> =>
    sendChatFileAttempt<ChatFileSettledResult>(
      attempts,
      (attempt) => save({ ...request, attempt }),
      {
        keep: () => {
          show({})
          holdDraft()
        },
        untouched: chatFileUntouchedBy,
        aside: request.aside === true,
        era: era?.()
      }
    )
  const answered = (next: MobileChatFileSaveStatus | null): void => {
    askAgain = false
    show({ status: next })
    holdDraft()
  }
  const refused = (next: NonNullable<typeof unresolved>): void => {
    unresolved = next
    answered(next)
  }
  const attemptSave = async (say?: 'mine' | 'revive'): Promise<void> => {
    // Said until a save gets through: no reconnecting brings the original back, only a copy helps.
    const lost = isOriginalLost(state.status) ? state.status : null
    if (!connected()) {
      // A choice still to be made stays on the screen.
      show({ status: waitsForPerson() ? unresolved : (lost ?? { state: 'offline' }) })
      return
    }
    const sent = state.text
    show({ status: lost ?? { state: 'saving' } })
    let result: ChatFileSettledResult
    try {
      result = await send({
        content: sent,
        // Over someone else's text only at the person's word, so no try after it may do that again.
        ...(say || unresolved ? {} : { base }),
        ...(say === 'mine' ? { overwrite: true } : say ? { revive: true } : {})
      })
    } catch (error) {
      if (isChatFileNotRestorableError(errorMessage(error))) {
        refused({ state: 'deleted', unrestorable: true })
        return
      }
      const said = mobileChatFileFailure(error)
      const failure =
        connected() && said.state !== 'offline' ? said : (lost ?? ({ state: 'offline' } as const))
      // What was typed since may do, where this text never will.
      const other = chatFileUntouchedBy(error) && state.text !== sent && !say
      show({ status: other ? null : failure })
      holdDraft()
      if (other && state.unsaved) {
        return attemptSave()
      }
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
        if (merged && state.text === sent) {
          settle(merged.content, { text: merged.content, status })
        } else {
          settle(sent, { status })
        }
        onSaved(revision)
        return
      }
      case 'conflict':
        refused({ state: 'conflict', by: result.by })
        return
      case 'missing':
        refused(unresolved?.state === 'deleted' ? unresolved : { state: 'deleted' })
        return
      case 'not-utf8':
        // Said only while the chat still holds the text the save started from.
        answered(state.text === savedText ? null : { state: 'failed', reason: 'other' })
    }
  }

  /** One request at a time, so each knows what became of the one before. */
  const alone = async <T>(work: () => Promise<T>): Promise<T> => {
    while (running) {
      await running.catch(() => {})
    }
    const mine = work().finally(() => {
      running = null
    })
    running = mine
    return mine
  }
  const runSave = async (say?: 'mine' | 'revive'): Promise<void> => {
    clearTimeout(timer)
    await alone(async () => {
      if (say) {
        await attemptSave(say)
      } else if (waitsForPerson()) {
        if (state.status !== unresolved) {
          show({ status: unresolved })
        }
      } else if (state.unsaved) {
        await attemptSave()
      } else if (state.status?.state !== 'saved') {
        show({ status: null })
      }
    })
    if (newerText()) {
      schedule()
    }
  }
  const newerText = (): boolean => state.status?.state === 'saved' && state.unsaved
  const schedule = (delay = PAUSE_MS): void => {
    clearTimeout(timer)
    timer = setTimeout(() => void runSave(), delay)
  }

  if (draft && (draft.content !== hostText || draft.unresolved || unanswered())) {
    if (draft.baseHash !== base || hostText === null) {
      savedText = null
      base = draft.baseHash
    }
    if (draft.unresolved) {
      unresolved = { state: 'conflict', by: { by: 'outside' } }
      askAgain = true
    }
    show({ text: draft.content, status: unresolved })
    schedule()
  } else if (draft) {
    // The chat shows this text, and nothing is on its way.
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
    saveMine: (): Promise<void> => runSave('mine'),
    /** Puts the file back with this phone's text; one that is there again is compared first. */
    restoreFile: (): Promise<void> => runSave('revive'),
    /** Shows the chat's text once this phone's is safe among the file's versions. */
    takeLatest: (readLatest: () => Promise<string>): Promise<'taken' | 'kept' | 'failed'> =>
      alone(async () => {
        const mine = state.text
        try {
          if (state.unsaved && (await send({ content: mine, aside: true })).status !== 'saved') {
            return 'failed'
          }
          const latest = await readLatest()
          // Typed while it was kept: those words are nowhere else yet.
          if (state.text !== mine) {
            return 'kept'
          }
          // Read after the answer, so whatever landed before is in it.
          settleChatFileAttempts(attempts)
          settle(latest, { text: latest, status: null })
          return 'taken'
        } catch {
          show({})
          holdDraft()
          return 'failed'
        }
      }),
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
