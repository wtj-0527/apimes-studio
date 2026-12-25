const releasePattern = /(?!0\.0\.[0-3](?:-|$))(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}/
export const upgradeVersion = new RegExp(`^(${releasePattern.source})(?:-[\\w.-]+)?$`)

export function upgradeFiles(version: string) {
  const release = upgradeVersion.exec(version)?.[1]
  if (!release) {
    throw new Error('Invalid upgrade version')
  }
  const source = `pre-${release}`
  return {
    source,
    markerName: release === '0.0.4' ? 'version' : `version-${release}`,
    snapshotName: `from-${source}`,
    removalPrefix: `.pending-remove-${source}-`,
    skippedName: `upgrade-${release}-skipped`
  }
}

export function snapshotReleases(names: string[]) {
  const releases = new Set<string>()
  for (const name of names) {
    const release = /^(?:from-pre-(\d+\.\d+\.\d+)$|\.pending-remove-pre-(\d+\.\d+\.\d+)-)/.exec(
      name
    )
    const version = release?.[1] ?? release?.[2]
    if (version && upgradeVersion.test(version)) {
      releases.add(version)
    }
  }
  const order = new Intl.Collator('en', { numeric: true })
  return [...releases].sort((a, b) => order.compare(b, a))
}
