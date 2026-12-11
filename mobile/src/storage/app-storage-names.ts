// Mes fork layer (docs/mes/FORK.md): what APIMes Studio names its keys in the phone's storage and
// keychain.
import { isMesForkActive } from '../../../src/shared/branding/mes-fork-mode'

/** A storage key: `apimes:<name>` (`orca:<name>` in upstream suites). */
export function appKey(name: string): string {
  return `${isMesForkActive() ? 'apimes' : 'orca'}:${name}`
}

/** A storage key or keychain item in the dotted form: `apimes.<name>` (`orca.<name>`). */
export function appItem(name: string): string {
  return `${isMesForkActive() ? 'apimes' : 'orca'}.${name}`
}
