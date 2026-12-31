// How a client learns what became of a save whose answer it lost: the host keeps, with the versions
// themselves, which numbered attempt made which one. Texts are never compared for it.
import * as z from 'zod'
import { errorMessage } from '../errors/error-message'
import { createNonSecureContextUuid } from '../identifiers/non-secure-context-uuid'
import { isRefusedByHost } from '../older-versions/hosts-before'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { isChatFileNoOriginalError, isChatFileNotRestorableError } from './chat-file-edit'

/** One try at changing a chat's file. */
export type ChatFileAttempt = {
  /** From when the file was opened; the host takes no attempt from before it lost track of some. */
  era?: string | undefined
  /** One editor's run of edits; it outlives a restart with them. */
  key: string
  /** Grows with every try, so one that arrives late is told from the newest. */
  n: number
  /** Set while a try after this one went unanswered: if one of those landed, this goes on from it. */
  since?: number | undefined
  /** With `since`: what became of them before this era can't be told, so no base stands in for them. */
  lost?: true | undefined
}

export const ChatFileAttemptSchema = lazyZodSchema(() =>
  z
    .strictObject({
      era: z.string().max(128).optional(),
      key: z.uuid(),
      n: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      since: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
      lost: z.literal(true).optional()
    })
    .refine(
      ({ n, since }) => since === undefined || since < n,
      'An attempt follows the ones before it'
    )
)

/** What an editor remembers of its tries: `known` is the last one whose outcome it learned. */
export type ChatFileAttempts = {
  key: string
  n: number
  known: number
  era?: string | undefined
  /** The unanswered ones are from an earlier era, so only the person can settle them. */
  lost?: true | undefined
}

export const ChatFileAttemptsSchema = lazyZodSchema(() =>
  z.object({
    key: z.uuid(),
    n: z.number().int(),
    known: z.number().int(),
    era: z.string().optional(),
    lost: z.literal(true).optional()
  })
)

export const newChatFileAttempts = (): ChatFileAttempts => ({
  key: createNonSecureContextUuid(),
  n: 0,
  known: 0
})

/** Whatever was sent before has shown itself in the text these edits now start from. */
export function settleChatFileAttempts(attempts: ChatFileAttempts): void {
  attempts.known = attempts.n
  attempts.lost = undefined
}

export const chatFileAttemptUnanswered = ({ n, known }: ChatFileAttempts): boolean => n !== known

/** Turned away before the file was touched. */
export function chatFileUntouchedBy(error: unknown): boolean {
  const message = errorMessage(error)
  return (
    isChatFileNoOriginalError(message) ||
    isChatFileNotRestorableError(message) ||
    isRefusedByHost(error) ||
    /file_too_large|unknown method|unauthorized|forbidden/i.test(message)
  )
}

/** A host that keeps losing track would have this ask for ever. */
const ASKS_MAX = 8

type Unsettled = { status: 'superseded'; seen: number } | { status: 'resync'; era: string }

/** Numbers a request and notes its outcome. `keep` runs before each send, so a restart knows of it. */
export async function sendChatFileAttempt<T extends { status: string }>(
  attempts: ChatFileAttempts,
  send: (attempt: ChatFileAttempt) => Promise<T | Unsettled>,
  options: {
    keep?: () => void
    untouched: (error: unknown) => boolean
    /** Never becomes the file's text, so its answer tells nothing of the saves before it. */
    aside?: boolean
    /** The newest era the host gave for this file. */
    era?: string | undefined
    /** A refused save is tried again from the same base, so those before it stay unanswered. */
    keepsBase?: boolean
  }
): Promise<T> {
  if (!chatFileAttemptUnanswered(attempts)) {
    attempts.era = options.era ?? attempts.era
  } else if (attempts.era === undefined && options.era !== undefined) {
    attempts.era = options.era
    attempts.lost = true
  }
  for (let ask = 0; ask < ASKS_MAX; ask += 1) {
    const unanswered = chatFileAttemptUnanswered(attempts)
    attempts.n += 1
    const { key, n, known, era, lost } = attempts
    if (options.aside && !unanswered) {
      attempts.known = n
    }
    options.keep?.()
    let result: T | Unsettled
    try {
      result = await send({
        key,
        n,
        ...(era === undefined ? {} : { era }),
        ...(unanswered ? { since: known, ...(lost ? { lost } : {}) } : {})
      })
    } catch (error) {
      // Turned away before the file was touched, so this one never landed.
      if (!unanswered && !options.aside && options.untouched(error)) {
        attempts.known = n
      }
      throw error
    }
    if (isSuperseded(result)) {
      // A restart forgot tries the host has seen; one of them may have landed.
      attempts.n = Math.max(n, result.seen)
    } else if (isResync(result)) {
      attempts.era = result.era
      if (unanswered) {
        attempts.lost = true
      } else {
        attempts.known = n
      }
    } else {
      if (!options.aside && (result.status === 'saved' || !unanswered || !options.keepsBase)) {
        settleChatFileAttempts(attempts)
      }
      return result
    }
  }
  throw new Error('The chat’s computer keeps losing track of this file’s saves')
}

const isSuperseded = (result: { status: string }): result is Unsettled & { status: 'superseded' } =>
  result.status === 'superseded'
const isResync = (result: { status: string }): result is Unsettled & { status: 'resync' } =>
  result.status === 'resync'
