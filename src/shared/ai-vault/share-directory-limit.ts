// Keep recency order for search while reserving space for directly selectable chats.
export function limitShareChats<T>(rows: T[], limit: number, worker: (row: T) => boolean) {
  if (rows.length <= limit) {
    return rows
  }
  let ordinary = rows.reduce((n, row) => n + Number(!worker(row)), 0)
  let workers = Math.max(0, limit - ordinary)
  ordinary = Math.min(ordinary, limit)
  return rows.filter((row) => (worker(row) ? workers-- > 0 : ordinary-- > 0))
}
