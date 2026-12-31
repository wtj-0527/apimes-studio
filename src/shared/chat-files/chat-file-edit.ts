// A chat's file as people and agents edit it: what a save asks, what it answers, and the row each chat keeps of it.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { AgentJournalStatusItem } from '../agent-session/journal/agent-session-journal-types'
import type { AgentJournalTypedByWithOwner } from '../agent-session/journal/agent-journal-typed-by'

export const CHAT_FILE_EDIT_FRAME_KIND = 'chat-file-edit.v1'

/** How a host starts its refusal to write over a file whose original it doesn't hold. */
export const CHAT_FILE_NO_ORIGINAL_ERROR = 'This chat has no safe copy of the file as it was sent'
export const isChatFileNoOriginalError = (message: string): boolean =>
  message.includes(CHAT_FILE_NO_ORIGINAL_ERROR)

/** How a host refuses to put a deleted file back where it might write over one, or leave half of one. */
export const CHAT_FILE_NOT_RESTORABLE_ERROR = 'This disk can’t put a deleted file back safely'
export const isChatFileNotRestorableError = (message: string): boolean =>
  message.includes(CHAT_FILE_NOT_RESTORABLE_ERROR)

/** Who wrote a version: a person as their messages are stamped, `sent` for the file as it arrived,
 *  `outside` for a program that changed it without asking. */
export type ChatFileWriter = AgentJournalTypedByWithOwner | { by: 'sent' } | { by: 'outside' }

/** The version an edit started from: by number, or by the text or bytes the editor read. */
export type ChatFileBase = { revision: number } | { signature: string } | { sha256: string }

export type ChatFileVersion = {
  revision: number
  at: number
  size: number
  by: ChatFileWriter
  current?: true
  original?: true
}

export type ChatFileSaveResult =
  | {
      status: 'saved'
      revision: number
      unchanged?: true
      /** The text now in the chat, when another person's edits were merged into it. */
      merged?: { content: string; by: ChatFileWriter }
    }
  | { status: 'conflict'; revision: number; by: ChatFileWriter }
  | { status: 'missing' }
  | { status: 'not-utf8' }
  /** A newer attempt of the same editor was here first; nothing was written. */
  | { status: 'superseded'; seen: number }
  /** The host can't tell of this editor's earlier attempts; nothing was written. */
  | { status: 'resync'; era: string }

/** What a numbered attempt ends in. */
export type ChatFileSettledResult = Exclude<
  ChatFileSaveResult,
  { status: 'superseded' } | { status: 'resync' }
>

const text = () => z.string().max(512)
const WriterSchema = lazyZodSchema(() =>
  z.union([
    z.object({ by: z.enum(['host', 'sent', 'outside']), owner: ownerSchema() }),
    z.object({
      by: z.literal('device'),
      deviceId: text(),
      account: text().optional(),
      accountId: text().optional(),
      own: z.boolean().optional(),
      computer: text().optional(),
      phone: text().optional(),
      owner: ownerSchema()
    }),
    z.object({
      by: z.literal('agent'),
      deviceId: text().optional(),
      own: z.boolean().optional()
    })
  ])
)

function ownerSchema() {
  return z
    .object({
      accountId: text(),
      name: text().optional(),
      computer: text().optional(),
      phone: text().optional()
    })
    .optional()
}

export const parseChatFileWriter = (value: unknown): ChatFileWriter | null => {
  const parsed = WriterSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

const VersionSchema = lazyZodSchema(() =>
  z.object({
    revision: z.number().int().nonnegative(),
    at: z.number(),
    size: z.number().int().nonnegative(),
    by: WriterSchema,
    current: z.literal(true).optional(),
    original: z.literal(true).optional()
  })
)
export type ChatFileVersions = { versions: ChatFileVersion[]; era?: string | undefined }

export const ChatFileVersionsSchema = lazyZodSchema(() =>
  z.object({ versions: z.array(VersionSchema), era: z.string().optional() })
)

export const ChatFileSaveResultSchema = lazyZodSchema(() =>
  z.discriminatedUnion('status', [
    z.object({
      status: z.literal('saved'),
      revision: z.number().int(),
      unchanged: z.literal(true).optional(),
      merged: z.object({ content: z.string(), by: WriterSchema }).optional()
    }),
    z.object({ status: z.literal('conflict'), revision: z.number().int(), by: WriterSchema }),
    z.object({ status: z.literal('missing') }),
    z.object({ status: z.literal('not-utf8') }),
    z.object({ status: z.literal('superseded'), seen: z.number().int() }),
    z.object({ status: z.literal('resync'), era: z.string() })
  ])
)

/** The newest edit of one file, as a chat's row tells it. */
export type ChatFileEdit = {
  path: string
  name: string
  revision: number
  at: number
  by: ChatFileWriter
}

const EditSchema = lazyZodSchema(() =>
  z.object({
    path: z.string(),
    name: z.string(),
    revision: z.number().int(),
    at: z.number(),
    by: WriterSchema
  })
)

export function chatFileEditOf(
  row: Partial<Pick<AgentJournalStatusItem, 'providerFrame'>>
): ChatFileEdit | null {
  const frame = row.providerFrame
  if (frame?.provider !== 'orca' || frame.kind !== CHAT_FILE_EDIT_FRAME_KIND) {
    return null
  }
  try {
    return EditSchema.parse(JSON.parse(frame.payload.head))
  } catch {
    return null
  }
}

/** The row's frame for one reader, with the editor as they should read them. */
export function chatFileEditFrameFor(
  row: Pick<AgentJournalStatusItem, 'providerFrame'>,
  edit: ChatFileEdit,
  by: ChatFileWriter
): AgentJournalStatusItem['providerFrame'] {
  const frame = row.providerFrame
  return frame && by !== edit.by
    ? { ...frame, payload: { ...frame.payload, head: JSON.stringify({ ...edit, by }) } }
    : frame
}
