// A bot's GitHub repositories (Bot.github.repos), as the desktop and the phone tick them: by
// installation, absent while it works in all of them, new ones included.

/** The repositories `bot` keeps to once `repoId` is ticked or unticked; undefined is all of them. */
export function gitHubReposAfter(
  kept: readonly string[] | undefined,
  all: readonly string[],
  repoId: string,
  on: boolean
): string[] | undefined {
  const now = new Set(kept ?? all)
  if (on) {
    now.add(repoId)
  } else {
    now.delete(repoId)
  }
  return all.every((id) => now.has(id)) ? undefined : all.filter((id) => now.has(id))
}

/** `repos` with `installationId`'s list replaced; undefined when no installation keeps a list. */
export function gitHubReposWith(
  repos: Readonly<Record<string, readonly string[]>> | undefined,
  installationId: string,
  next: string[] | undefined
): Record<string, string[]> | undefined {
  const kept = Object.fromEntries(
    Object.entries(repos ?? {})
      .filter(([id]) => id !== installationId)
      .map(([id, list]) => [id, [...list]])
  )
  if (next) {
    kept[installationId] = next
  }
  return Object.keys(kept).length > 0 ? kept : undefined
}
