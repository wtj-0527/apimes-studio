// Which numbered saves of each chat file this app has sent, kept across a restart until answered.
import * as z from 'zod'
import {
  chatFileAttemptUnanswered,
  chatFileUntouchedBy,
  newChatFileAttempts,
  sendChatFileAttempt
} from '#shared/chat-files/chat-file-attempt'
import type { ChatFileSettledResult } from '#shared/chat-files/chat-file-edit'
import { lazyZodSchema } from '#shared/schema/lazy-zod-schema'
import { chatFileTarget } from '@/lib/files/access/chat-store-file'
import { saveChatFile, type ChatFileSaveRequest } from '@/runtime/files/chat-files/chat-file-client'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { chatFileKeyOf } from './chat-file-save-status'

const RecordSchema = lazyZodSchema(() =>
  z.object({
    key: z.uuid(),
    n: z.number().int(),
    known: z.number().int(),
    /** The version the edits of these attempts started from. */
    base: z.string()
  })
)
type AttemptsRecord = z.infer<typeof RecordSchema>

const records = new Map<string, AttemptsRecord>()
const storageKey = (key: string): string => `chat-file-save-attempts:${key}`

function recordOf(file: OpenFile): AttemptsRecord | null {
  const key = chatFileKeyOf(file)
  const held = records.get(key)
  if (held) {
    return held
  }
  try {
    const stored = RecordSchema.parse(JSON.parse(localStorage.getItem(storageKey(key)) ?? 'null'))
    records.set(key, stored)
    return stored
  } catch {
    return null
  }
}

function keepRecord(file: OpenFile, record: AttemptsRecord): void {
  const key = storageKey(chatFileKeyOf(file))
  try {
    if (chatFileAttemptUnanswered(record)) {
      localStorage.setItem(key, JSON.stringify(record))
    } else {
      localStorage.removeItem(key)
    }
  } catch {
    // A full store only costs what a restart would have known.
  }
}

/** Whether the chat may hold a text of this tab it hasn't said it took. */
export function chatFileSaveUnanswered(file: OpenFile): boolean {
  const record = recordOf(file)
  return record !== null && chatFileAttemptUnanswered(record)
}

/** Saves an open chat file so that a lost answer can be asked for with the next save. */
export async function saveOpenChatFile(
  file: OpenFile,
  request: Omit<ChatFileSaveRequest, 'attempt' | 'path'>,
  beforeSend?: () => void
): Promise<ChatFileSettledResult> {
  const base = JSON.stringify(request.base ?? null)
  const record = recordOf(file) ?? { ...newChatFileAttempts(), base }
  records.set(chatFileKeyOf(file), record)
  if (!request.aside && record.base !== base) {
    // The tab has shown a newer text of the chat since, with whatever landed before in it.
    record.known = record.n
    record.base = base
  }
  let sent = false
  try {
    return await sendChatFileAttempt<ChatFileSettledResult>(
      record,
      (attempt) =>
        saveChatFile(chatFileTarget(file), { ...request, path: file.filePath, attempt }, () => {
          beforeSend?.()
          sent = true
        }),
      {
        keep: () => keepRecord(file, record),
        untouched: (error) => !sent || chatFileUntouchedBy(error),
        aside: request.aside === true
      }
    )
  } finally {
    keepRecord(file, record)
  }
}
