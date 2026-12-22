// Release-time guards for the Android APK. Pure functions; prepare-android-release.mjs
// supplies the published manifest and tag state.
//
// The APK is sideloaded today (no Google Play), but it follows Play's rules so a later
// Play listing needs no renumbering, and because Android itself refuses an update whose
// versionCode is not higher than the installed one:
// - versionCode strictly increases across published releases, max 2100000000.
// - versionName (marketing version) never goes backwards. Each rebuild has its own tag.
// iOS has its own rules (CFBundleVersion per marketing version, closed App Store trains);
// the iOS workflow resolves those from App Store Connect in Fastlane.

export const PLAY_MAX_VERSION_CODE = 2100000000

// versionCode follows the marketing version so only one number is ever chosen by hand:
// major * 1000000 + minor * 10000 + patch * 100 + rebuild (0-99, for store re-uploads of the
// same version). 0.0.82 -> 8200, 1.2.3 -> 1020300. Majors up to 2099 fit under Play's ceiling.
export function versionCodeBase(version: string): number {
  const [major, minor, patch] = version.split('.').map(Number)
  return major * 1000000 + minor * 10000 + patch * 100
}

export function androidReleaseTag(version: string, versionCode: number): string {
  const suffix = versionCode === versionCodeBase(version) ? '' : `-${versionCode}`
  return `android-v${version}${suffix}`
}

export type PublishedAndroidRelease = { version: string; versionCode: number }

export type AndroidReleaseCheck = {
  version: string
  versionCode: number
  published: PublishedAndroidRelease | null
  // Commit the exact build tag points to, or null when the tag does not exist.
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

// One-time renumbering (2026-12-10): sideloaded test builds reached 0.0.81 (versionCode 45)
// before any store listing, and every platform restarts at 0.0.1 for the first stable release.
// Android only refuses a lower versionCode, and 0.0.1 is 100 > 45, so 0.0.1 may follow a
// published version up to 0.0.81. Once 0.0.1 is published the normal forward-only rules apply.
export const NUMBERING_RESET = { version: '0.0.1', maxPublished: '0.0.81' } as const

function isNumberingReset(version: string, published: PublishedAndroidRelease): boolean {
  return (
    version === NUMBERING_RESET.version &&
    compareSemver(published.version, NUMBERING_RESET.maxPublished) <= 0
  )
}

const bumpHint =
  'Run the "Mobile Version Bump" workflow (it opens the app.json PR), merge it, then run the release again with release_version left empty.'

// Returns the reasons the release must not publish; empty means it may.
export function androidReleaseProblems(check: AndroidReleaseCheck): string[] {
  const problems: string[] = []
  const { version, versionCode, published, tagCommit, commit } = check
  if (versionCode > PLAY_MAX_VERSION_CODE) {
    problems.push(
      `versionCode ${versionCode} exceeds Google Play's maximum ${PLAY_MAX_VERSION_CODE}.`
    )
  }
  // A failed publish can leave a tag before latest.json advances.
  const rerun = tagCommit !== null && tagCommit === commit
  const codeBase = versionCodeBase(version)
  if (versionCode < codeBase || versionCode > codeBase + 99) {
    problems.push(
      `versionCode ${versionCode} does not match version ${version}; it must be ${codeBase} (up to ${codeBase + 99} for re-uploads). ${bumpHint}`
    )
  }
  if (tagCommit !== null && !rerun) {
    problems.push(
      `${androidReleaseTag(version, versionCode)} is already released from commit ${tagCommit.slice(0, 10)}. ${bumpHint}`
    )
  }
  if (versionCode > codeBase && published?.version !== version) {
    problems.push(`A rebuild requires ${version} to be the current published version.`)
  }
  if (published) {
    const order = compareSemver(version, published.version)
    if (order < 0 && !isNumberingReset(version, published)) {
      problems.push(
        `Version ${version} is lower than the published ${published.version}. ${bumpHint}`
      )
    } else if (order === 0 && versionCode === codeBase) {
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

export type VersionBump = 'patch' | 'minor' | 'major'

// The next marketing version and its versionCode. An explicit version must move forward.
export function nextMobileVersion(
  current: string,
  bump: VersionBump,
  explicit = ''
): { version: string; versionCode: number } {
  let version = explicit.trim()
  if (version) {
    if (!/^\d+\.\d+\.\d+$/.test(version)) {
      throw new Error(`Version ${version} must use x.y.z format`)
    }
    if (compareSemver(version, current) <= 0) {
      throw new Error(`Version ${version} must be higher than the current ${current}`)
    }
  } else {
    const [major, minor, patch] = current.split('.').map(Number)
    version =
      bump === 'major'
        ? `${major + 1}.0.0`
        : bump === 'minor'
          ? `${major}.${minor + 1}.0`
          : `${major}.${minor}.${patch + 1}`
  }
  const versionCode = versionCodeBase(version)
  if (versionCode > PLAY_MAX_VERSION_CODE) {
    throw new Error(`versionCode ${versionCode} exceeds Google Play's maximum`)
  }
  return { version, versionCode }
}
