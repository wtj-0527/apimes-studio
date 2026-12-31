// The computers removed here. Each stays out until it is allowed in the list or uses a pairing code, also
// under the new key it gets once its data is wiped.
const MAX_UNSURE = 20

export type RemovedEntry = {
  deviceKey: string
  /** Absent for a computer whose app gave none. */
  mark?: string
  name: string
  /** `unsure`: it asked while nothing could tell it from a removed one. */
  state: 'removed' | 'unsure' | 'allowed'
}
type Asker = { deviceKey: string; mark?: string; name: string }

export type RemovedVerdict = 'allowed' | 'removed' | 'unsure'

export function removedVerdict(
  entries: readonly RemovedEntry[],
  { deviceKey, mark }: Pick<Asker, 'deviceKey' | 'mark'>
): RemovedVerdict {
  const own = entries.find((entry) => entry.deviceKey === deviceKey)
  if (own && own.state !== 'unsure') {
    return own.state
  }
  const removed = entries.filter((entry) => entry.state === 'removed')
  if (mark && removed.some((entry) => entry.mark === mark)) {
    return 'removed'
  }
  return removed.some((entry) => !mark || !entry.mark) ? 'unsure' : 'allowed'
}

const without = (entries: readonly RemovedEntry[], deviceKey: string) =>
  entries.filter((entry) => entry.deviceKey !== deviceKey)

export function withRemoved(entries: readonly RemovedEntry[], one: Asker): RemovedEntry[] {
  return [...without(entries, one.deviceKey), { ...one, state: 'removed' }]
}

/** Null when the list needs no change. */
export function withUnsure(entries: readonly RemovedEntry[], one: Asker): RemovedEntry[] | null {
  const unsure = entries.filter((entry) => entry.state === 'unsure')
  return entries.some((entry) => entry.deviceKey === one.deviceKey) || unsure.length >= MAX_UNSURE
    ? null
    : [...entries, { ...one, state: 'unsure' }]
}

/** Allows a computer, and every earlier key of the same one. Null when nothing here kept it out. */
export function withAllowed(entries: readonly RemovedEntry[], one: Asker): RemovedEntry[] | null {
  const own = entries.find((entry) => entry.deviceKey === one.deviceKey)
  if (own ? own.state === 'allowed' : removedVerdict(entries, one) === 'allowed') {
    return null
  }
  const mark = one.mark ?? own?.mark
  const others = without(entries, one.deviceKey).filter((entry) => !mark || entry.mark !== mark)
  return [...others, { ...one, ...(mark ? { mark } : {}), state: 'allowed' }]
}
