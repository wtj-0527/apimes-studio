import type { RelayRouteState } from './relay-route-state.js'

const TAIL_MS = 5 * 60_000
export function acceptsTail(rows: RelayRouteState['unsettled'], id: string, now: number) {
  return rows.some((row) => row.userId === id && row.since <= now && now - row.since <= TAIL_MS)
}
