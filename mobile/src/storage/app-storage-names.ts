// Mes fork layer (docs/mes/FORK.md): what APIMes Studio names its keys in the phone's storage and
// keychain. Builds before the rename used Orca's `orca:` / `orca.`; legacy-storage-migration.ts
// moves those, and pairing-keychain.ts still reads keychain items under the old names.
import { isMesForkActive } from '../../../src/shared/branding/mes-fork-mode'

/** A storage key: `apimes:<name>` (`orca:<name>` in upstream suites). */
export function appKey(name: string): string {
  return `${isMesForkActive() ? 'apimes' : 'orca'}:${name}`
}

/** A storage key or keychain item in the dotted form: `apimes.<name>` (`orca.<name>`). */
export function appItem(name: string): string {
  return `${isMesForkActive() ? 'apimes' : 'orca'}.${name}`
}

/** The name builds before the rename gave a key or keychain item, or null when it has none. */
export function legacyStorageName(name: string): string | null {
  if (name.startsWith('apimes:')) {
    return `orca:${name.slice('apimes:'.length)}`
  }
  return name.startsWith('apimes.') ? `orca.${name.slice('apimes.'.length)}` : null
}
