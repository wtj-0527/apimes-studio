import { beforeEach, describe, expect, it, vi } from 'vitest'

const storage = new Map<string, string>()
const granted = new Set<string>()
const written = new Map<string, number[]>()
const picks: (string | undefined)[] = []
let nextPick = 'content://tree/Download'

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => void storage.set(key, value)
  }
}))

vi.mock('../media-picking/native-media-device', () => ({ discardUnreturnedMediaFile: () => {} }))

vi.mock('expo-file-system', () => {
  class Directory {
    constructor(readonly uri: string) {}
    // A folder whose grant is gone refuses new files, as SAF does with a SecurityException.
    createFile(name: string) {
      if (!granted.has(this.uri)) {
        throw new Error('Permission Denial')
      }
      const uri = `${this.uri}/${name}`
      return {
        uri,
        open: () => ({
          writeBytes: async (bytes: Uint8Array) =>
            void written.set(uri, [...(written.get(uri) ?? []), ...bytes]),
          close: () => {}
        })
      }
    }
    static async pickDirectoryAsync(initialUri?: string) {
      picks.push(initialUri)
      granted.add(nextPick)
      return new Directory(nextPick)
    }
  }
  // A downloaded file: three bytes, then the end.
  class File {
    readonly type = 'text/csv'
    readonly size = 3
    constructor(readonly name: string) {}
    open() {
      let read = false
      return {
        readBytes: async () => {
          const bytes = read ? new Uint8Array() : new Uint8Array([1, 2, 3])
          read = true
          return bytes
        },
        close: () => {}
      }
    }
  }
  return { Directory, File, FileMode: { ReadOnly: 0, WriteOnly: 1 } }
})

const { saveAndroidAttachment } = await import('./save-android-attachment')
const { File } = await import('expo-file-system')

const download = (name: string) => new File(name)

describe('saveAndroidAttachment', () => {
  beforeEach(() => {
    storage.clear()
    granted.clear()
    written.clear()
    picks.length = 0
    nextPick = 'content://tree/Download'
  })

  it('asks for a folder once, then saves there until its grant stops working', async () => {
    await saveAndroidAttachment(download('a.csv'))
    await saveAndroidAttachment(download('b.csv'))
    expect(picks).toEqual([undefined])
    expect([...written.keys()]).toEqual([
      'content://tree/Download/a.csv',
      'content://tree/Download/b.csv'
    ])

    // Revoked in Settings: the next save asks again, from where the old folder was.
    granted.clear()
    nextPick = 'content://tree/Documents'
    await saveAndroidAttachment(download('c.csv'))
    await saveAndroidAttachment(download('d.csv'))
    expect(picks).toEqual([undefined, 'content://tree/Download'])
    expect(written.get('content://tree/Documents/d.csv')).toEqual([1, 2, 3])
  })
})
