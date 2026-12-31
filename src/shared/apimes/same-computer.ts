/** What tells whether a listed computer is one already known. */
type KnownComputer = { publicKeyB64: string; installMark?: string }

/**
 * The known computer a listed one is: the same key, or the same install after its data was wiped, which
 * changes the key. Only ever joins rows; access is decided by keys alone. Two known computers with one
 * mark are a copied machine, so neither is taken.
 */
export function reinstalledAs<T extends KnownComputer>(
  listed: { publicKey: string; installMark?: string },
  known: readonly T[],
  online: (one: T) => boolean
): T | null {
  if (!listed.installMark || known.some((one) => one.publicKeyB64 === listed.publicKey)) {
    return null
  }
  const same = known.filter((one) => one.installMark === listed.installMark)
  return same.length === 1 && !online(same[0]!) ? same[0]! : null
}
