import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { ForwarderUsage } from './forwarder-protocol.js'

// What the forwarder said and nobody is charged for. APIMes lists it for an administrator to check.

/**
 * `unticketed`: this relay never sent the account there. `disabled`: arrived while the forwarder was
 * disabled. `held`: the same, in a numbered batch the forwarder keeps and sends again once enabled.
 * `unconfirmed`: on its way to APIMes at that moment. `unsettled`: the last usage never arrived.
 */
export type ReviewReason = 'unticketed' | 'disabled' | 'held' | 'unconfirmed' | 'unsettled'

const MAX_ROWS = 2_000
const MAX_REPORTED = 500
/** Stands for every account past MAX_ROWS, so their bytes are still in the sum. */
const EVERYONE_ELSE = '0'

const RowSchema = z.object({
  userId: z.string(),
  reason: z.string(),
  bytes: z.number(),
  desktopBytes: z.number(),
  at: z.number(),
  /** Which change this was, for APIMes to confirm. */
  change: z.number()
})
export const UsageReviewSchema = z.object({
  /** A lost file starts new totals, which APIMes must not take for these. */
  source: z.string(),
  change: z.number(),
  confirmed: z.number(),
  rows: z.array(RowSchema)
})
export type UsageReviewState = z.infer<typeof UsageReviewSchema>

const sum = (left: number, right: number | undefined) =>
  Math.min(Number.MAX_SAFE_INTEGER, left + Math.round(right ?? 0))

/** Running totals per account and reason, so sending them twice counts them once. */
export class UsageReview {
  constructor(
    private readonly state: { review?: UsageReviewState },
    private readonly now: () => number
  ) {}

  /** The caller saves. */
  add(reason: ReviewReason, rows: readonly ForwarderUsage[]): void {
    const counted = rows.filter((row) => reason === 'unsettled' || row.bytes || row.desktop_bytes)
    if (counted.length === 0) {
      return
    }
    const review = (this.state.review ??= {
      source: randomUUID(),
      change: 0,
      confirmed: 0,
      rows: []
    })
    const change = ++review.change
    const known = new Map(review.rows.map((row) => [`${row.userId}\0${row.reason}`, row]))
    const entry = (userId: string) => {
      const key = `${userId}\0${reason}`
      const row = known.get(key)
      if (row || (known.size >= MAX_ROWS && userId !== EVERYONE_ELSE)) {
        return row
      }
      const added = { userId, reason, bytes: 0, desktopBytes: 0, at: 0, change }
      known.set(key, added)
      review.rows.push(added)
      return added
    }
    let bytes = 0
    for (const row of counted) {
      const id = row.user_id
      const account = /^[1-9][0-9]{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n
      const held = entry(account ? id : EVERYONE_ELSE) ?? entry(EVERYONE_ELSE)!
      held.bytes = sum(held.bytes, row.bytes)
      held.desktopBytes = sum(held.desktopBytes, row.desktop_bytes)
      held.at = this.now()
      held.change = change
      bytes = sum(sum(bytes, row.bytes), row.desktop_bytes)
    }
    console.warn(
      JSON.stringify({
        event: 'apimes_relay_usage_set_aside',
        reason,
        accounts: counted.length,
        bytes
      })
    )
  }

  /** What APIMes has not confirmed; undefined when that is nothing. */
  status() {
    const { review } = this.state
    const rows = review?.rows
      .filter((row) => row.change > review.confirmed)
      .sort((left, right) => left.change - right.change)
    if (!review || !rows?.length) {
      return undefined
    }
    // Never half a change: confirming it would lose the rest. One change can hold MAX_ROWS.
    const last = rows[Math.min(rows.length, MAX_REPORTED) - 1]!.change
    const sent = rows.filter((row) => row.change <= last)
    return {
      source: review.source,
      change: last,
      rows: sent.map((row) => ({
        user_id: row.userId,
        reason: row.reason,
        bytes: row.bytes,
        desktop_bytes: row.desktopBytes,
        at: new Date(row.at).toISOString()
      }))
    }
  }

  /** True when that was news; the caller saves. */
  confirm(answer: { source: string; change: number }): boolean {
    const { review } = this.state
    if (!review || review.source !== answer.source || answer.change <= review.confirmed) {
      return false
    }
    review.confirmed = Math.min(answer.change, review.change)
    return true
  }
}
