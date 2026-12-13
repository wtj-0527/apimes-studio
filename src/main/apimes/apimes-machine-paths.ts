// APIMes fork layer (docs/apimes/FORK.md): machine paths built from apimes-machine-names.ts, for main
// process code. Upstream test mode keeps Orca's names.
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { orcaHomeDirName, orcaNamePrefix } from '../../shared/branding/apimes-machine-names'

/** A path under the OS temp dir named `apimes-studio-<name>` (`orca-<name>` upstream). */
export function ownTempPath(name: string): string {
  return join(tmpdir(), `${orcaNamePrefix()}${name}`)
}

/** A path inside the home folder this app owns (~/.apimes-studio, ~/.orca upstream). */
export function ownHomePath(...segments: string[]): string {
  return join(homedir(), orcaHomeDirName(), ...segments)
}

// Callers that also need the bare temp dir import it from here, which keeps their import list
// the same length as upstream's.
export { tmpdir }
