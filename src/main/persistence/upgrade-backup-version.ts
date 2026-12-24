export const upgradeVersion = /^0\.0\.[45](?:-[\w.-]+)?$/

export function upgradeFiles(version: string) {
  const current = version.startsWith('0.0.5')
  const release = current ? '0.0.5' : '0.0.4'
  const source = `pre-${release}`
  return {
    source,
    markerName: current ? 'version-0.0.5' : 'version',
    snapshotName: `from-${source}`,
    removalPrefix: `.pending-remove-${source}-`,
    skippedName: `upgrade-${release}-skipped`
  }
}
