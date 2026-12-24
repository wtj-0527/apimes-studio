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

// Download/APIMes through MediaStore: each save gets its own content URI.
const downloads: string[] = []
vi.mock('../../../modules/apimes-mobile-web-shell/src/index', () => ({
  saveToDownloads: async (_uri: string, name: string) => {
    downloads.push(name)
    return `content://media/external/downloads/${downloads.length}`
  }
}))
let androidVersion = 37
let storageGrant = 'granted'
const permissionRequests: string[] = []
vi.mock('react-native', () => ({
  Platform: {
    OS: 'android',
    get Version() {
      return androidVersion
    }
  },
  PermissionsAndroid: {
    PERMISSIONS: { WRITE_EXTERNAL_STORAGE: 'android.permission.WRITE_EXTERNAL_STORAGE' },
    RESULTS: { GRANTED: 'granted' },
    request: async (permission: string) => {
      permissionRequests.push(permission)
      return storageGrant
    }
  }
}))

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
    get uri() {
      return `file:///cache/${this.name}`
    }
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

const {
  androidSaveFolderName,
  clearAndroidSaveFolder,
  pickAndroidSaveFolder,
  saveAndroidAttachment
} = await import('./save-android-attachment')
const { File } = await import('expo-file-system')

const download = (name: string) => new File(name)

describe('saveAndroidAttachment', () => {
  beforeEach(() => {
    storage.clear()
    granted.clear()
    written.clear()
    picks.length = 0
    downloads.length = 0
    permissionRequests.length = 0
    androidVersion = 37
    storageGrant = 'granted'
    nextPick = 'content://tree/Download'
  })

  it('saves to Download/APIMes without asking for a folder or a permission', async () => {
    await expect(saveAndroidAttachment(download('a.csv'))).resolves.toEqual({
      uri: 'content://media/external/downloads/1',
      name: 'a.csv',
      mime: 'text/csv'
    })
    await saveAndroidAttachment(download('b.csv'))
    expect(downloads).toEqual(['a.csv', 'b.csv'])
    expect(picks).toEqual([])
    expect(permissionRequests).toEqual([])
  })

  it('keeps saving to a folder picked before while its grant works, then falls back to Download/APIMes', async () => {
    await pickAndroidSaveFolder()
    await expect(saveAndroidAttachment(download('a.csv'))).resolves.toMatchObject({
      folderUri: 'content://tree/Download',
      uri: 'content://tree/Download/a.csv'
    })
    expect(written.get('content://tree/Download/a.csv')).toEqual([1, 2, 3])

    // Revoked in Android Settings: no picker, the save lands in Download/APIMes.
    granted.clear()
    await saveAndroidAttachment(download('b.csv'))
    expect(downloads).toEqual(['b.csv'])
    expect(picks).toEqual([undefined])

    await clearAndroidSaveFolder()
    granted.add('content://tree/Download')
    await saveAndroidAttachment(download('c.csv'))
    expect(downloads).toEqual(['b.csv', 'c.csv'])
  })

  it('asks for storage access on Android 9 and older, and refuses the save without it', async () => {
    androidVersion = 28
    await saveAndroidAttachment(download('a.csv'))
    expect(permissionRequests).toEqual(['android.permission.WRITE_EXTERNAL_STORAGE'])

    storageGrant = 'denied'
    await expect(saveAndroidAttachment(download('b.csv'))).rejects.toMatchObject({
      code: 'native_save_permission_denied'
    })
    expect(downloads).toEqual(['a.csv'])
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
