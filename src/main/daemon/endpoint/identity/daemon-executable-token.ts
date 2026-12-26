// Packaged macOS staged the Rust daemon under `Application Support`; its own argv names that path again,
// which tells one spaced executable path apart from a wrapper followed by a relative argument.
function argvRepeatsExecutablePath(commandLine: string, candidate: string): boolean {
  return ['--entry-path', '--spawner-exec-path'].some((flag) =>
    commandLine.includes(`${flag} ${candidate}`)
  )
}

export function extractExecutableToken(commandLine: string): string {
  const trimmed = commandLine.trimStart()
  if (trimmed.length === 0) {
    return ''
  }
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    const quote = trimmed[0]
    const closingQuote = trimmed.indexOf(quote, 1)
    return closingQuote === -1 ? trimmed.slice(1) : trimmed.slice(1, closingQuote)
  }
  const nulIndex = trimmed.indexOf('\0')
  if (nulIndex !== -1) {
    return trimmed.slice(0, nulIndex)
  }
  // Unquoted Windows absolute executable paths may contain spaces (e.g., C:\Program Files\...).
  if (/^[a-z]:\\/i.test(trimmed)) {
    const exeMatch = /^([a-z]:\\(?:(?!\s+[-/]).)*?\.exe)(?=\s|$)/i.exec(trimmed)
    if (exeMatch) {
      return exeMatch[1]
    }
  }
  // Unquoted macOS `ps` output may contain spaces inside `.app/` bundle paths before CLI flags.
  if (trimmed.startsWith('/')) {
    const argIndex = trimmed.search(/\s+(?:-|\/)/)
    const candidate = (argIndex === -1 ? trimmed : trimmed.slice(0, argIndex)).trimEnd()
    if (
      !/\s/.test(candidate) ||
      candidate.includes('.app/') ||
      argvRepeatsExecutablePath(trimmed, candidate)
    ) {
      return candidate
    }
  }
  const spaceIndex = trimmed.search(/\s/)
  return spaceIndex === -1 ? trimmed : trimmed.slice(0, spaceIndex)
}
