import { beforeEach, describe, expect, it, vi } from 'vitest'

const storage = new Map<string, string>()
const granted = new Set<string>()
const written = new Map<string, number[]>()
const picks: (string | undefined)[] = []
let nextPick: string | null = 'content://tree/Download'

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => void storage.set(key, value),
    removeItem: async (key: string) => void storage.delete(key)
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
      if (nextPick === null) {
        // Back or Cancel in the picker, as FileSystemModule.kt rejects it.
        throw Object.assign(new Error('The file picker was cancelled by the user'), {
          code: 'ERR_PICKER_CANCELLED'
        })
      }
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

const { androidSaveFolderName, clearAndroidSaveFolder, saveAndroidAttachment } =
  await import('./save-android-attachment')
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

  it('reports a cancelled pick as cancelled, keeping no folder, and asks again after a clear', async () => {
    nextPick = null
    await expect(saveAndroidAttachment(download('a.csv'))).rejects.toMatchObject({
      code: 'native_save_cancelled'
    })
    expect(storage.size).toBe(0)
    expect(written.size).toBe(0)

    nextPick = 'content://tree/Download'
    await saveAndroidAttachment(download('b.csv'))
    await clearAndroidSaveFolder()
    nextPick = 'content://tree/Documents'
    await saveAndroidAttachment(download('c.csv'))
    expect(picks).toEqual([undefined, undefined, undefined])
    expect(written.get('content://tree/Documents/c.csv')).toEqual([1, 2, 3])
  })
})

describe('androidSaveFolderName', () => {
  it('reads the folder name out of a SAF tree URI', () => {
    const tree = 'content://com.android.externalstorage.documents/tree/'
    expect(androidSaveFolderName(`${tree}primary%3ADownload`)).toBe('Download')
    expect(androidSaveFolderName(`${tree}primary%3ADocuments%2FReports%202026`)).toBe(
      'Reports 2026'
    )
    expect(androidSaveFolderName(`${tree}primary%3ADownload/document/primary%3ADownload`)).toBe(
      'Download'
    )
    expect(androidSaveFolderName(`${tree}1A2B-3C4D%3A`)).toBeNull()
    expect(androidSaveFolderName(`${tree}primary%3A`)).toBeNull()
    expect(androidSaveFolderName('content://tree/%E0%A4%A')).toBeNull()
    expect(androidSaveFolderName('file:///sdcard/Download')).toBeNull()
  })
})
