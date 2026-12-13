// APIMes fork layer (docs/apimes/FORK.md): what APIMes Studio names its keys in the phone's storage and
// keychain.
import { isApimesForkActive } from '../../../src/shared/branding/apimes-fork-mode'

/** A storage key: `apimes:<name>` (`orca:<name>` in upstream suites). */
export function appKey(name: string): string {
  return `${isApimesForkActive() ? 'apimes' : 'orca'}:${name}`
}

/** A storage key or keychain item in the dotted form: `apimes.<name>` (`orca.<name>`). */
export function appItem(name: string): string {
  return `${isApimesForkActive() ? 'apimes' : 'orca'}.${name}`
}
