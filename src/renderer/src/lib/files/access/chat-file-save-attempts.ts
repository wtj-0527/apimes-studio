// Which numbered saves each editor of a chat file has sent. A lost answer's record outlives a restart, and
// only the editor that gets the same draft back takes it up: another window's edits are other edits.
import * as z from 'zod'
import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'
import {
  ChatFileAttemptsSchema,
  chatFileAttemptUnanswered,
  chatFileUntouchedBy,
  newChatFileAttempts,
  sendChatFileAttempt,
  settleChatFileAttempts
} from '#shared/chat-files/chat-file-attempt'
import type { ChatFileSettledResult } from '#shared/chat-files/chat-file-edit'
import { getWrittenContentDiskSignature } from '#shared/file-write/disk-baseline-signature'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { chatFileTarget } from '@/lib/files/access/chat-store-file'
import {
  chatFileEraOf,
  saveChatFile,
  type ChatFileSaveRequest
} from '@/runtime/files/chat-files/chat-file-client'
import { useAppStore } from '@/store/index'
import { editorBufferIdOfView } from '@/store/slices/editor/buffers/editor-buffer-views'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { chatFileKeyOf } from './chat-file-save-status'

const RecordSchema = lazyZodSchema(() =>
  ChatFileAttemptsSchema.extend({
    /** The version the edits of these attempts started from. */
    base: z.string(),
    /** Signatures of the edits' last texts, sent or typed since; a restart brings back one of them. */
    drafts: z.array(z.string()),
    at: z.number()
  })
)
type AttemptsRecord = z.infer<typeof RecordSchema>

// More than are typed between two writes of the restored draft.
const DRAFTS_MAX = 200
const KEPT_MS = 30 * 24 * 60 * 60 * 1000

/** Each editor's own record here, by the buffer its tabs share. */
const records = new Map<string, AttemptsRecord>()
/** Records an earlier run left for the draft an editor here was given back; none once it was looked for. */
const leftBehind = new Map<string, AttemptsRecord | null>()

const editorOf = (file: OpenFile): string => editorBufferIdOfView(useAppStore.getState(), file.id)
const storagePrefix = (file: OpenFile): string => `chat-file-save-attempts:${chatFileKeyOf(file)}:`
const baseOf = (file: OpenFile): string =>
  JSON.stringify(
    file.lastKnownDiskSignature === undefined ? null : { signature: file.lastKnownDiskSignature }
  )

function storedRecord(storageKey: string): AttemptsRecord | null {
  try {
    return RecordSchema.parse(JSON.parse(localStorage.getItem(storageKey) ?? 'null'))
  } catch {
    return null
  }
}

function keepRecord(file: OpenFile, record: AttemptsRecord): void {
  const key = storagePrefix(file) + record.key
  try {
    if (chatFileAttemptUnanswered(record)) {
      record.at = Date.now()
      localStorage.setItem(key, JSON.stringify(record))
    } else {
      localStorage.removeItem(key)
    }
  } catch {
    // A full store only costs what a restart would have known.
  }
}

function noteDraft(record: AttemptsRecord, text: string): void {
  const signature = getWrittenContentDiskSignature(text)
  if (record.drafts.at(-1) !== signature) {
    record.drafts = [...record.drafts, signature].slice(-DRAFTS_MAX)
  }
}

function findLeftBehind(file: OpenFile, draft: string): AttemptsRecord | null {
  const prefix = storagePrefix(file)
  const base = baseOf(file)
  const signature = getWrittenContentDiskSignature(draft)
  let found: AttemptsRecord | null = null
  try {
    const keys = Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at))
    for (const key of keys) {
      const record = key?.startsWith(prefix) ? storedRecord(key) : null
      if (key && record && Date.now() - record.at > KEPT_MS) {
        localStorage.removeItem(key)
      } else if (
        record?.base === base &&
        record.drafts.includes(signature) &&
        record.at > (found?.at ?? 0)
      ) {
        found = record
      }
    }
  } catch {
    // Without a store nothing was left.
  }
  return found
}

/** This editor's record, or the one it may take up; `draft` is what it held before anything was typed. */
function recordFor(file: OpenFile, draft: string | undefined): AttemptsRecord | null {
  const editor = editorOf(file)
  const own = records.get(editor)
  if (own) {
    return own
  }
  if (!leftBehind.has(editor) && draft !== undefined) {
    leftBehind.set(editor, findLeftBehind(file, draft))
  }
  return leftBehind.get(editor) ?? null
}

/** One window at a time numbers under a key, until it closes. False where that can't be told. */
async function holdKey(key: string): Promise<boolean> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  if (!locks) {
    return false
  }
  return new Promise((resolve) => {
    locks
      .request(`chat-file-save-attempts:${key}`, { ifAvailable: true }, (lock) => {
        resolve(lock !== null)
        return lock ? new Promise<never>(() => {}) : undefined
      })
      .catch(() => resolve(false))
  })
}

async function ownRecord(file: OpenFile, base: string, sent: string): Promise<AttemptsRecord> {
  const editor = editorOf(file)
  const left = records.has(editor) ? null : recordFor(file, sent)
  const taken = left !== null && (await holdKey(left.key))
  const own = records.get(editor)
  if (own) {
    return own
  }
  const record: AttemptsRecord =
    left && taken
      ? // Its window may have noted more before it closed.
        (storedRecord(storagePrefix(file) + left.key) ?? left)
      : { ...newChatFileAttempts(), base, drafts: [], at: Date.now() }
  records.set(editor, record)
  leftBehind.set(editor, null)
  if (!taken) {
    await holdKey(record.key)
  }
  return record
}

/** Notes what is typed, so that a restart finds the record of these edits again. */
export function noteChatFileTyping(file: OpenFile, before: string | undefined, text: string): void {
  if (!isCommittedAgentSessionAttachmentPath(file.filePath)) {
    return
  }
  const editor = editorOf(file)
  if (before === undefined) {
    // New edits of a tab that had none, so an unanswered save before them was of others.
    const own = records.get(editor)
    if (own && chatFileAttemptUnanswered(own)) {
      records.delete(editor)
    }
    leftBehind.set(editor, null)
    return
  }
  const record = recordFor(file, before)
  if (record && record === records.get(editor) && chatFileAttemptUnanswered(record)) {
    noteDraft(record, text)
    keepRecord(file, record)
  }
}

/** Whether the chat may hold a text of this tab it hasn't said it took. */
export function chatFileSaveUnanswered(file: OpenFile): boolean {
  if (!isCommittedAgentSessionAttachmentPath(file.filePath)) {
    return false
  }
  const record = recordFor(file, useAppStore.getState().editorDrafts[file.id])
  return record !== null && chatFileAttemptUnanswered(record)
}

/** Saves an open chat file so that a lost answer can be asked for with the next save. */
export async function saveOpenChatFile(
  file: OpenFile,
  request: Omit<ChatFileSaveRequest, 'attempt' | 'path'>,
  beforeSend?: () => void
): Promise<ChatFileSettledResult> {
  const base = request.base ? JSON.stringify(request.base) : baseOf(file)
  const text = new TextDecoder().decode(request.content)
  const record = await ownRecord(file, base, text)
  if (!request.aside && record.base !== base) {
    // The tab has shown a newer text of the chat since, with whatever landed before in it.
    settleChatFileAttempts(record)
    record.base = base
  }
  noteDraft(record, text)
  const target = chatFileTarget(file)
  let sent = false
  try {
    return await sendChatFileAttempt<ChatFileSettledResult>(
      record,
      (attempt) =>
        saveChatFile(target, { ...request, path: file.filePath, attempt }, () => {
          beforeSend?.()
          sent = true
        }),
      {
        keep: () => keepRecord(file, record),
        untouched: (error) => !sent || chatFileUntouchedBy(error),
        aside: request.aside === true,
        era: chatFileEraOf(target, file.filePath)
      }
    )
  } finally {
    keepRecord(file, record)
  }
}
