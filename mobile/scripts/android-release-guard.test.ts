import { describe, expect, it } from 'vitest'
import {
  androidReleaseProblems,
  androidReleaseTag,
  compareSemver,
  versionCodeBase
} from './android-release-guard.mjs'

const published = { version: '0.0.75', versionCode: 7500 }
const base = {
  version: '0.0.76',
  versionCode: 7600,
  published,
  tagCommit: null,
  commit: 'c'.repeat(40)
}

describe('versionCodeBase', () => {
  it('derives the versionCode from the marketing version', () => {
    expect(versionCodeBase('0.0.82')).toBe(8200)
    expect(versionCodeBase('1.2.3')).toBe(1020300)
    expect(versionCodeBase('2099.99.99')).toBeLessThanOrEqual(2100000000)
  })
})

describe('androidReleaseProblems', () => {
  it('rejects a versionCode that does not follow the version', () => {
    expect(androidReleaseProblems({ ...base, versionCode: 45 }).join('\n')).toMatch(
      /versionCode 45 does not match version 0\.0\.76; it must be 7600/
    )
    expect(androidReleaseProblems({ ...base, versionCode: 7699 }).join(' ')).toContain(
      'current published version'
    )
    expect(androidReleaseProblems({ ...base, versionCode: 7700 }).join('\n')).toMatch(
      /does not match/
    )
  })

  it('accepts a bumped version and versionCode', () => {
    expect(androidReleaseProblems(base)).toEqual([])
    expect(androidReleaseProblems({ ...base, published: null })).toEqual([])
  })

  it('rejects re-publishing the released version from another commit', () => {
    const problems = androidReleaseProblems({
      ...base,
      version: '0.0.75',
      versionCode: 7500,
      tagCommit: 'a'.repeat(40)
    })
    expect(problems.join('\n')).toMatch(/android-v0\.0\.75 is already released/)
    expect(problems.join('\n')).toMatch(/release_version left empty/)
  })

  it('reserves a separate tag per rebuild and only retries unfinished uploads', () => {
    const rebuild = { ...base, version: '0.0.75', versionCode: 7501 }
    expect(androidReleaseTag('0.0.75', 7500)).toBe('android-v0.0.75')
    expect(androidReleaseTag('0.0.75', 7501)).toBe('android-v0.0.75-7501')
    expect(androidReleaseProblems(rebuild)).toEqual([])
    expect(androidReleaseProblems({ ...rebuild, versionCode: 7599 })).toEqual([])
    expect(androidReleaseProblems({ ...rebuild, tagCommit: base.commit })).toEqual([])
    expect(androidReleaseProblems({ ...rebuild, tagCommit: 'other' }).join(' ')).toContain(
      'android-v0.0.75-7501 is already released'
    )
    for (const versionCode of [7501, 7502]) {
      expect(
        androidReleaseProblems({
          ...rebuild,
          tagCommit: base.commit,
          published: { ...published, versionCode }
        }).join(' ')
      ).toContain('must be higher')
    }
  })

  it('rejects a version bump without a versionCode bump', () => {
    expect(
      androidReleaseProblems({
        ...base,
        version: '0.0.75',
        versionCode: 7500,
        tagCommit: null,
        published: { version: '0.0.74', versionCode: 7500 }
      }).join('\n')
    ).toMatch(/versionCode 7500 must be higher than the published 7500/)
  })

  it('rejects going backwards and a published version without a tag', () => {
    expect(
      androidReleaseProblems({ ...base, version: '0.0.74', versionCode: 7601 }).join('\n')
    ).toMatch(/lower than the published 0\.0\.75/)
    expect(
      androidReleaseProblems({ ...base, version: '0.0.75', versionCode: 7500 }).join('\n')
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

describe('one-time 0.0.1 renumbering', () => {
  const reset = { ...base, version: '0.0.1', versionCode: 100 }
  it('allows 0.0.1 after the sideloaded 0.0.81 (versionCode 45)', () => {
    expect(
      androidReleaseProblems({ ...reset, published: { version: '0.0.81', versionCode: 45 } })
    ).toEqual([])
  })
  it('still requires a higher versionCode', () => {
    expect(
      androidReleaseProblems({
        ...reset,
        published: { version: '0.0.81', versionCode: 8100 }
      }).join('\n')
    ).toMatch(/must be higher than the published 8100/)
  })
  it('does not reopen once a later version is published', () => {
    expect(
      androidReleaseProblems({
        ...reset,
        published: { version: '0.0.82', versionCode: 8200 }
      }).join('\n')
    ).toMatch(/lower than the published 0\.0\.82/)
  })
})
