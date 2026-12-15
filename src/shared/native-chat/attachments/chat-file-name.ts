/** A file name split so the extension stays visible while the stem truncates ("long-rep…" + ".pdf"). */
export function splitChatFileName(name: string): { stem: string; extension: string } {
  const dot = name.lastIndexOf('.')
  // A leading dot is a hidden file's name, and a long tail is part of the name, not a type.
  if (dot <= 0 || name.length - dot > 11) {
    return { stem: name, extension: '' }
  }
  return { stem: name.slice(0, dot), extension: name.slice(dot) }
}

/** The uppercased extension (`ZIP`, `PDF`), or null when the name has none. */
export function chatFileTypeLabel(name: string): string | null {
  const { extension } = splitChatFileName(name)
  return extension.length > 1 ? extension.slice(1).toUpperCase() : null
}

export function chatFileBaseName(path: string): string {
  return path.split(/[\\/]/).at(-1) || path
}
