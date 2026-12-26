import { useState } from 'react'

// Keep the order, not the rows: labels, availability and selection must stay live.
export function usePickerOrder<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  freezeAt: 'open' | 'interaction'
) {
  const [order, setOrder] = useState<ReadonlyMap<string, number> | null>(null)
  const freeze = () => {
    if (!order) {
      const current = new Map(items.map((item, index) => [keyOf(item), index]))
      setOrder((previous) => previous ?? current)
    }
  }
  if (freezeAt === 'open' && items.length && !order) {
    freeze()
  }
  const rank = (item: T) => order?.get(keyOf(item)) ?? Number.MAX_SAFE_INTEGER
  return { items: order ? [...items].sort((a, b) => rank(a) - rank(b)) : items, freeze }
}
