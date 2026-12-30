/**
 * Takes one of `most` per id, each given back after `refillMs`. Kept past a connection: dialing again
 * must not refill it.
 */
export function refillingAllowance(most: number, refillMs: number): (id: string) => boolean {
  const spent = new Map<string, { left: number; at: number }>()
  return (id) => {
    const now = performance.now()
    for (const [key, { left, at }] of spent) {
      if (left + (now - at) / refillMs >= most) {
        spent.delete(key)
      }
    }
    const held = spent.get(id) ?? { left: most, at: now }
    const left = Math.min(most, held.left + (now - held.at) / refillMs)
    spent.set(id, { left: left >= 1 ? left - 1 : left, at: now })
    return left >= 1
  }
}
