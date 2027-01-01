// The forwarder's traffic plan counts by the calendar in Beijing, which has no daylight saving.
const ZONE_MS = 8 * 60 * 60_000
const DAY_MS = 24 * 60 * 60_000
const KEPT_DAYS = 70

export type TrafficMark = { day: number; total: number }

const dayOf = (at: number) => Math.floor((at + ZONE_MS) / DAY_MS)

/** The day the current period began, counted from 1970 in Beijing. */
function periodDay(now: number, resetDay: number): number {
  const local = new Date(now + ZONE_MS)
  const month = local.getUTCMonth() - (local.getUTCDate() < resetDay ? 1 : 0)
  return Math.floor(Date.UTC(local.getUTCFullYear(), month, resetDay) / DAY_MS)
}

export function periodStart(now: number, resetDay: number): number {
  return periodDay(now, resetDay) * DAY_MS - ZONE_MS
}

/** Notes the running total each day opened with, so the reset day can change at any time. */
export function markDay(marks: TrafficMark[], now: number, total: number): void {
  const day = dayOf(now)
  if ((marks.at(-1)?.day ?? -1) < day) {
    marks.push({ day, total })
    marks.splice(0, Math.max(0, marks.length - KEPT_DAYS))
  }
}

/** Without a mark that old everything counted so far belongs to this period. */
export function periodTraffic(
  marks: readonly TrafficMark[],
  now: number,
  resetDay: number,
  total: number
): number {
  const start = periodDay(now, resetDay)
  return total - (marks.findLast(({ day }) => day <= start)?.total ?? 0)
}
