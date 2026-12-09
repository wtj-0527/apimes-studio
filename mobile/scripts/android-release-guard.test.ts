import { describe, expect, it } from 'vitest'
import { androidReleaseProblems, compareSemver } from './android-release-guard.mjs'

const published = { version: '0.0.75', versionCode: 39 }
const base = {
  version: '0.0.76',
  versionCode: 40,
  published,
  tagCommit: null,
  commit: 'c'.repeat(40)
}

describe('androidReleaseProblems', () => {
  it('accepts a bumped version and versionCode', () => {
    expect(androidReleaseProblems(base)).toEqual([])
    expect(androidReleaseProblems({ ...base, published: null })).toEqual([])
  })

  it('rejects re-publishing the released version from another commit', () => {
    const problems = androidReleaseProblems({
      ...base,
      version: '0.0.75',
      versionCode: 39,
      tagCommit: 'a'.repeat(40)
    })
    expect(problems.join('\n')).toMatch(/android-v0\.0\.75 is already released/)
    expect(problems.join('\n')).toMatch(/release_version left empty/)
  })

  it('allows re-running the release of the same commit', () => {
    expect(
      androidReleaseProblems({
        ...base,
        version: '0.0.75',
        versionCode: 39,
        tagCommit: base.commit
      })
    ).toEqual([])
  })

  it('rejects a version bump without a versionCode bump', () => {
    expect(androidReleaseProblems({ ...base, versionCode: 39 }).join('\n')).toMatch(
      /versionCode 39 must be higher than the published 39/
    )
  })

  it('rejects going backwards and a published version without a tag', () => {
    expect(
      androidReleaseProblems({ ...base, version: '0.0.74', versionCode: 41 }).join('\n')
    ).toMatch(/lower than the published 0\.0\.75/)
    expect(
      androidReleaseProblems({ ...base, version: '0.0.75', versionCode: 41 }).join('\n')
    ).toMatch(/0\.0\.75 is already published/)
  })

  it('enforces the Google Play versionCode ceiling', () => {
    expect(androidReleaseProblems({ ...base, versionCode: 2100000001 }).join('\n')).toMatch(
      /exceeds Google Play's maximum/
    )
  })
})

describe('compareSemver', () => {
  it('compares numerically, not lexically', () => {
    expect(compareSemver('0.0.100', '0.0.99')).toBe(1)
    expect(compareSemver('0.1.0', '0.0.200')).toBe(1)
    expect(compareSemver('1.2.3', '1.2.3')).toBe(0)
  })
})
