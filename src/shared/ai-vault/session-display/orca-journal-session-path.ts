const APIMES_STUDIO_JOURNAL_SESSION_MARKER = '#orca-journal:'

export function buildOrcaJournalSessionPath(dbPath: string, orcaSessionId: string): string {
  return `${dbPath}${APIMES_STUDIO_JOURNAL_SESSION_MARKER}${orcaSessionId}`
}

export function splitOrcaJournalSessionPath(
  filePath: string
): { dbPath: string; orcaSessionId: string } | null {
  const index = filePath.lastIndexOf(APIMES_STUDIO_JOURNAL_SESSION_MARKER)
  if (index <= 0) {
    return null
  }
  const dbPath = filePath.slice(0, index)
  const orcaSessionId = filePath.slice(index + APIMES_STUDIO_JOURNAL_SESSION_MARKER.length)
  if (
    !orcaSessionId ||
    orcaSessionId.includes('/') ||
    orcaSessionId.includes('\\') ||
    orcaSessionId.includes('#')
  ) {
    return null
  }
  return { dbPath, orcaSessionId }
}

export function isOrcaJournalSessionPath(filePath: string): boolean {
  return splitOrcaJournalSessionPath(filePath) !== null
}
