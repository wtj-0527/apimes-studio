import { normalizeTypedName } from '../../text/typed-name-normalization'

/** Typed-name normalization makes Build/build collide; reject saves that would make both names unresolvable. */
export function findCollidingEnvironmentName<T extends { name: string }>(
  environments: readonly T[],
  name: string
): T | undefined {
  const key = normalizeTypedName(name)
  return environments.find((entry) => normalizeTypedName(entry.name) === key)
}

export function availableDesktopName(environments: readonly { name: string }[], base: string) {
  const names = new Set(environments.map((e) => normalizeTypedName(e.name)))
  let candidate = base
  for (let n = 2; names.has(normalizeTypedName(candidate)); n++) {
    candidate = `${base} ${n}`
  }
  return candidate
}
