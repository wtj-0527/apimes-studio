// The computers removed here. Each stays out until it is allowed in the list or uses a pairing code, also
// under the new key it gets once its data is wiped, or the new install it says it is.
const MAX_UNSURE = 20
const MAX_LOGINS = 48

type Identity = {
  deviceKey: string
  /** What it says its install is; absent for a computer whose app gave none. */
  mark?: string
  /** Where the website says its sign-ins came from. */
  logins?: string[]
}
export type RemovedEntry = Identity & {
  name: string
  /** `unsure`: it asked while nothing could tell it from a removed one. */
  state: 'removed' | 'unsure' | 'allowed'
}
type Asker = Identity & { name: string }

export type RemovedVerdict = 'allowed' | 'removed' | 'unsure'

/** Whether two are one computer: any one of its key, its install and its sign-ins is enough. */
export const sameComputer = (a: Identity, b: Identity) =>
  a.deviceKey === b.deviceKey ||
  (a.mark !== undefined && a.mark === b.mark) ||
  a.logins?.some((login) => b.logins?.includes(login)) === true

export function removedVerdict(entries: readonly RemovedEntry[], one: Identity): RemovedVerdict {
  const own = entries.find((entry) => entry.deviceKey === one.deviceKey)
  if (own && own.state !== 'unsure') {
    return own.state
  }
  const removed = entries.filter((entry) => entry.state === 'removed')
  if (removed.some((entry) => sameComputer(entry, one))) {
    return 'removed'
  }
  return removed.some((entry) => !one.mark || !entry.mark) ? 'unsure' : 'allowed'
}

const joined = (...lists: (string[] | undefined)[]) => {
  const logins = [...new Set(lists.flatMap((list) => list ?? []))].slice(-MAX_LOGINS)
  return logins.length ? { logins } : {}
}

/** Removing a computer also ends what was allowed for it under an earlier key. */
export function withRemoved(entries: readonly RemovedEntry[], one: Asker): RemovedEntry[] {
  const own = entries.find((entry) => entry.deviceKey === one.deviceKey)
  const mark = one.mark ?? own?.mark
  const removed: RemovedEntry = {
    ...one,
    ...(mark ? { mark } : {}),
    ...joined(own?.logins, one.logins),
    state: 'removed'
  }
  return [
    ...entries.flatMap((entry): RemovedEntry[] =>
      entry === own
        ? []
        : [
            entry.state !== 'removed' && sameComputer(entry, removed)
              ? { ...entry, state: 'removed' }
              : entry
          ]
    ),
    removed
  ]
}

/** What a refused computer showed: a new sign-in of a removed one, or one that can't be told. Null when
 *  the list needs no change. */
export function withRefused(entries: readonly RemovedEntry[], one: Asker): RemovedEntry[] | null {
  if (removedVerdict(entries, one) === 'removed') {
    const at = entries.findIndex((entry) => entry.state === 'removed' && sameComputer(entry, one))
    const entry = entries[at]
    if (!entry || one.logins?.every((login) => entry.logins?.includes(login)) !== false) {
      return null
    }
    return entries.with(at, { ...entry, ...joined(entry.logins, one.logins) })
  }
  const unsure = entries.filter((entry) => entry.state === 'unsure')
  return entries.some((entry) => entry.deviceKey === one.deviceKey) || unsure.length >= MAX_UNSURE
    ? null
    : [...entries, { ...one, state: 'unsure' }]
}

function allowed(entries: readonly RemovedEntry[], one: Asker): RemovedEntry | null {
  const own = entries.find((entry) => entry.deviceKey === one.deviceKey)
  if (own ? own.state === 'allowed' : removedVerdict(entries, one) === 'allowed') {
    return null
  }
  const mark = one.mark ?? own?.mark
  return {
    ...one,
    ...(mark ? { mark } : {}),
    ...joined(own?.logins, one.logins),
    state: 'allowed'
  }
}

/** Allows a computer, and every earlier key of the same one. Null when nothing here kept it out. */
export function withAllowed(entries: readonly RemovedEntry[], one: Asker): RemovedEntry[] | null {
  const entry = allowed(entries, one)
  return entry && [...entries.filter((other) => !sameComputer(other, entry)), entry]
}

/** A pairing code lets in the one key that used it: a removed computer may have borrowed its install. */
export function withKeyAllowed(
  entries: readonly RemovedEntry[],
  one: Asker
): RemovedEntry[] | null {
  const entry = allowed(entries, one)
  return entry && [...entries.filter((other) => other.deviceKey !== entry.deviceKey), entry]
}

/** After the account told the installs of `keys`, which may each be one more key of a removed computer. */
export function withLearned(
  entries: readonly RemovedEntry[],
  keys: ReadonlySet<string>
): RemovedEntry[] {
  let next = [...entries]
  for (const { state, ...one } of entries.filter((entry) => keys.has(entry.deviceKey))) {
    if (state === 'removed') {
      next = withRemoved(next, one)
    } else if (state === 'unsure') {
      const isRemoved = next.some((entry) => entry.state === 'removed' && sameComputer(entry, one))
      next = next.map((entry) =>
        isRemoved && entry.deviceKey === one.deviceKey ? { ...entry, state: 'removed' } : entry
      )
    }
  }
  return next
}

/** One row for each computer that is kept out, however many keys it had. */
export const listedRemoved = (entries: readonly RemovedEntry[]) =>
  entries.filter(
    (entry, at) =>
      entry.state !== 'allowed' &&
      !entries.some(
        (later, i) => i > at && later.state === entry.state && sameComputer(later, entry)
      )
  )
