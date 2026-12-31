// How a client learns what became of a save whose answer it lost: the host keeps, with the versions
// themselves, which numbered attempt made which one. Texts are never compared for it.
import * as z from 'zod'
import { errorMessage } from '../errors/error-message'
import { createNonSecureContextUuid } from '../identifiers/non-secure-context-uuid'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { isChatFileNoOriginalError } from './chat-file-edit'

/** One try at changing a chat's file. */
export type ChatFileAttempt = {
  /** One editor's run of edits; it outlives a restart with them. */
  key: string
  /** Grows with every try, so one that arrives late is told from the newest. */
  n: number
  /** Set while a try after this one went unanswered: if one of those landed, this goes on from it. */
  since?: number | undefined
}

export const ChatFileAttemptSchema = lazyZodSchema(() =>
  z.strictObject({
    key: z.uuid(),
    n: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    since: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional()
  })
)

/** What an editor remembers of its tries: `known` is the last one whose outcome it learned. */
export type ChatFileAttempts = { key: string; n: number; known: number }

export const newChatFileAttempts = (): ChatFileAttempts => ({
  key: createNonSecureContextUuid(),
  n: 0,
  known: 0
})

export const chatFileAttemptUnanswered = ({ n, known }: ChatFileAttempts): boolean => n !== known

/** Turned away before the file was touched. */
export function chatFileUntouchedBy(error: unknown): boolean {
  const message = errorMessage(error)
  return (
    isChatFileNoOriginalError(message) ||
    /file_too_large|unknown method|method_not_found|unauthorized|forbidden/i.test(message)
  )
}

/** Numbers a request and notes its outcome. `keep` runs before each send, so a restart knows of it. */
export async function sendChatFileAttempt<T extends { status: string }>(
  attempts: ChatFileAttempts,
  send: (attempt: ChatFileAttempt) => Promise<T | { status: 'superseded'; seen: number }>,
  options: {
    keep?: () => void
    untouched: (error: unknown) => boolean
    /** Never becomes the file's text, so its answer tells nothing of the saves before it. */
    aside?: boolean
  }
): Promise<T> {
  for (;;) {
    const unanswered = chatFileAttemptUnanswered(attempts)
    attempts.n += 1
    const { key, n, known } = attempts
    if (options.aside && !unanswered) {
      attempts.known = n
    }
    options.keep?.()
    let result: T | { status: 'superseded'; seen: number }
    try {
      result = await send({ key, n, ...(unanswered ? { since: known } : {}) })
    } catch (error) {
      // Turned away before the file was touched, so this one never landed.
      if (!unanswered && !options.aside && options.untouched(error)) {
        attempts.known = n
      }
      throw error
    }
    if (!isSuperseded(result)) {
      if (!options.aside) {
        attempts.known = n
      }
      return result
    }
    // A restart forgot tries the host has seen; one of them may have landed.
    attempts.n = Math.max(n, result.seen)
  }
}

const isSuperseded = (result: {
  status: string
}): result is { status: 'superseded'; seen: number } => result.status === 'superseded'
