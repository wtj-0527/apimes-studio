import { join } from 'node:path'
import { legacyMachine } from './apimes-legacy-machine'
import { orcaFileName } from './apimes-machine-names'

export function devProfilePaths(root: string): [string, string] {
  const current = join(root, orcaFileName(legacyMachine.dev))
  const previous = join(root, legacyMachine.dev)
  return [current, previous]
}
