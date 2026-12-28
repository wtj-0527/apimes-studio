type OpenedFile = { absolutePath?: string; worktreeId?: string; relativePath?: string }

// The file whose preview a tap is opening. Kept in memory, so a page restored after a reload opens nothing by itself.
let tapped: string | null = null

export function fileOpenKey({ absolutePath, worktreeId, relativePath }: OpenedFile): string {
  return JSON.stringify(absolutePath ? [absolutePath] : [worktreeId, relativePath])
}

export function noteFileTap(file: OpenedFile): void {
  tapped = fileOpenKey(file)
}

/** True once per tap. */
export function takeFileTap(key: string): boolean {
  if (tapped !== key) {
    return false
  }
  tapped = null
  return true
}
