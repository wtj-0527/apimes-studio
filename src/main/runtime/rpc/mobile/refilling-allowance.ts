type Allowance = { has: (id: string) => boolean; take: (id: string) => boolean }

/**
 * Gives out `most` per id, each given back after `refillMs`. Kept past a connection: dialing again
 * must not refill it.
 */
export function refillingAllowance(most: number, refillMs: number): Allowance {
  const spent = new Map<string, { left: number; at: number }>()
  const leftOf = (id: string, now: number) => {
    const held = spent.get(id)
    return held ? Math.min(most, held.left + (now - held.at) / refillMs) : most
  }
  const has = (id: string) => leftOf(id, performance.now()) >= 1
  return {
    has,
    take: (id) => {
      if (!has(id)) {
        return false
      }
      const now = performance.now()
      for (const key of spent.keys()) {
        if (leftOf(key, now) >= most) {
          spent.delete(key)
        }
      }
      spent.set(id, { left: leftOf(id, now) - 1, at: now })
      return true
    }
  }
}

/** One of `id`'s own and one of everyone's, or neither. */
export const takeBoth = (own: Allowance, id: string, all: Allowance): boolean =>
  own.has(id) && all.take('') && own.take(id)
