import { OLDER_PAGE_ROWS } from '../transcript/ingestion/use-mobile-older-page-loader'

export const INITIAL_LIMIT = 40
export const MAX_MESSAGES = 2000
const PAGE = 60

/** The next older page; `rows` below a normal page means the last one failed. */
export function nextPageWindow(limit: number, listLength: number, rows: number) {
  // Live output grows the list past the last read, so the next page counts from what is held.
  const held = Math.max(limit, listLength)
  const nextLimit = Math.min(held + (rows < OLDER_PAGE_ROWS ? rows : PAGE), MAX_MESSAGES)
  return nextLimit > held ? { nextLimit, pageLimit: nextLimit - held } : null
}
