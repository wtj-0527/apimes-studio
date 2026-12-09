// Release-time guards for the Android APK. Pure functions; prepare-android-release.mjs
// supplies the published manifest and tag state.
//
// The APK is sideloaded today (no Google Play), but it follows Play's rules so a later
// Play listing needs no renumbering, and because Android itself refuses an update whose
// versionCode is not higher than the installed one:
// - versionCode strictly increases across published releases, max 2100000000.
// - versionName (marketing version) never goes backwards and is never re-published from
//   a different commit.
// iOS has its own rules (CFBundleVersion per marketing version, closed App Store trains);
// the iOS workflow resolves those from App Store Connect in Fastlane.

export const PLAY_MAX_VERSION_CODE = 2100000000

export type PublishedAndroidRelease = { version: string; versionCode: number }

export type AndroidReleaseCheck = {
  version: string
  versionCode: number
  published: PublishedAndroidRelease | null
  // Commit the android-v<version> tag points to, or null when the tag does not exist.
  tagCommit: string | null
  commit: string
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) {
      return pa[i] < pb[i] ? -1 : 1
    }
  }
  return 0
}

const bumpHint =
  'Bump expo.version and expo.android.versionCode in mobile/app.json in a PR, merge it, then run the release again with release_version left empty.'

// Returns the reasons the release must not publish; empty means it may.
export function androidReleaseProblems(check: AndroidReleaseCheck): string[] {
  const problems: string[] = []
  const { version, versionCode, published, tagCommit, commit } = check
  if (versionCode > PLAY_MAX_VERSION_CODE) {
    problems.push(
      `versionCode ${versionCode} exceeds Google Play's maximum ${PLAY_MAX_VERSION_CODE}.`
    )
  }
  // Re-running the release of the same commit (e.g. a failed upload) is allowed.
  const rerun = tagCommit !== null && tagCommit === commit
  if (tagCommit !== null && !rerun) {
    problems.push(
      `android-v${version} is already released from commit ${tagCommit.slice(0, 10)}. ${bumpHint}`
    )
  }
  if (published && !rerun) {
    const order = compareSemver(version, published.version)
    if (order < 0) {
      problems.push(
        `Version ${version} is lower than the published ${published.version}. ${bumpHint}`
      )
    } else if (order === 0 && tagCommit === null) {
      problems.push(`Version ${version} is already published. ${bumpHint}`)
    }
    if (versionCode <= published.versionCode) {
      problems.push(
        `versionCode ${versionCode} must be higher than the published ${published.versionCode} (${published.version}); phones would refuse the update. ${bumpHint}`
      )
    }
  }
  return problems
}
