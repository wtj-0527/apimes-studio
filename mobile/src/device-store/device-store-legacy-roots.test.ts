import { describe, expect, it } from 'vitest'
import { adoptStoreFolder, type StoreFolder } from './device-store-legacy-roots'

function disk(existing: string[], failRename = false) {
  const folders = new Set(existing)
  const open = (parent: string, name: string): StoreFolder => {
    const uri = `${parent}/${name}`
    return {
      uri,
      exists: folders.has(uri),
      rename(newName) {
        if (failRename) {
          throw new Error('busy')
        }
        folders.delete(uri)
        folders.add(`${parent}/${newName}`)
      }
    }
  }
  return { open, folders }
}

describe('phone store folders', () => {
  it('rename the Orca-named drafts folder in place on the first launch after the update', () => {
    const { open, folders } = disk(['docs/orca-drafts'])
    expect(adoptStoreFolder(open, 'docs', 'apimes-drafts', 'orca-drafts').uri).toBe(
      'docs/apimes-drafts'
    )
    expect([...folders]).toEqual(['docs/apimes-drafts'])
  })

  it('keep using the old folder when the rename fails, so no draft is lost', () => {
    const { open } = disk(['docs/orca-drafts'], true)
    expect(adoptStoreFolder(open, 'docs', 'apimes-drafts', 'orca-drafts').uri).toBe(
      'docs/orca-drafts'
    )
  })

  it('leave an existing APIMes folder and a fresh install alone', () => {
    const both = disk(['docs/apimes-drafts', 'docs/orca-drafts'])
    expect(adoptStoreFolder(both.open, 'docs', 'apimes-drafts', 'orca-drafts').uri).toBe(
      'docs/apimes-drafts'
    )
    expect(both.folders.has('docs/orca-drafts')).toBe(true)
    const fresh = disk([])
    expect(adoptStoreFolder(fresh.open, 'docs', 'apimes-drafts', 'orca-drafts').uri).toBe(
      'docs/apimes-drafts'
    )
  })
})
