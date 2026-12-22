import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { legacyMachine } from '../../branding/apimes-legacy-machine'
import { orcaFileName } from '../../branding/apimes-machine-names'

export function pluginManifestPaths(dir: string): [string, string] {
  return [join(dir, orcaFileName(legacyMachine.manifest)), join(dir, legacyMachine.manifest)]
}

export async function pluginManifestPath(dir: string): Promise<string> {
  const [current, previous] = pluginManifestPaths(dir)
  if (current === previous) {
    return current
  }
  try {
    await lstat(current)
    return current
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return previous
    }
    throw error
  }
}
