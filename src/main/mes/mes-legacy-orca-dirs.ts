// Mes fork layer (docs/mes/FORK.md): the `.orca` folder this app keeps inside its own data folders
// (a bot's tools file and sign-ins, the MCP host list's ledger) is `.apimes-studio` now. At start
// each one an earlier build left is renamed once, so nothing it held is lost.
import { readdir, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { orcaFileNames } from '../../shared/branding/mes-machine-names'

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false
  )
}

/** Renames `<parent>/.orca` to `<parent>/.apimes-studio` while the new one does not exist. */
export async function adoptLegacyOrcaDir(parent: string): Promise<void> {
  const [own, legacy] = orcaFileNames('.orca')
  if (!legacy || (await exists(join(parent, own))) || !(await exists(join(parent, legacy)))) {
    return
  }
  await rename(join(parent, legacy), join(parent, own))
}

/** `folders` themselves, and each folder directly inside `roots` (one per bot). */
export async function adoptLegacyOrcaDirs(
  folders: readonly string[],
  roots: readonly string[]
): Promise<void> {
  const children = await Promise.all(
    roots.map(async (root) =>
      (await readdir(root, { withFileTypes: true }).catch(() => []))
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(root, entry.name))
    )
  )
  for (const folder of [...folders, ...children.flat()]) {
    await adoptLegacyOrcaDir(folder).catch((error: unknown) => {
      console.warn(`[mes] could not rename the .orca folder in ${folder}:`, error)
    })
  }
}
