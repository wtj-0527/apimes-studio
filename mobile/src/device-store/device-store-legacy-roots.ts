// Mes fork layer (docs/mes/FORK.md): the phone keeps its encrypted caches and unsent drafts under
// APIMes Studio's folder names. Builds before the rename used Orca's; the first launch after the
// update renames those folders in place, so no draft is lost. A failed rename keeps using the old
// folder rather than starting empty.

export type StoreFolder = {
  readonly uri: string
  readonly exists: boolean
  rename(newName: string): void
}

export type StoreFolderOpener = (parent: string, name: string) => StoreFolder

/** The store folder `name` under `parent`, taking over `legacyName` from builds before the rename. */
export function adoptStoreFolder(
  open: StoreFolderOpener,
  parent: string,
  name: string,
  legacyName: string
): StoreFolder {
  const current = open(parent, name)
  if (current.exists) {
    return current
  }
  const legacy = open(parent, legacyName)
  if (!legacy.exists) {
    return current
  }
  try {
    legacy.rename(name)
    return open(parent, name)
  } catch {
    return legacy
  }
}
