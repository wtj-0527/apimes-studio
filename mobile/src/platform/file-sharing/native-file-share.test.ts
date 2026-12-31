import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('expo-image-picker', () => ({
  getMediaLibraryPermissionsAsync: async () => ({ status: 'granted' }),
  PermissionStatus: { GRANTED: 'granted' }
}))
vi.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: async () => {},
  deactivateKeepAwake: async () => {}
}))

const opened: string[] = []
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }))
vi.mock('../../../modules/apimes-mobile-web-shell/src/index', () => ({
  openSavedFolder: async (_uri: string, folder: string | null) => {
    opened.push(folder ?? 'Download/APIMes')
    return { opened: true, location: '', canSaveTo: true, hasManager: true }
  },
  openSavedFile: async (uri: string, name: string, mime: string) =>
    void opened.push(`${uri}|${name}|${mime}`),
  shareFile: async () => {}
}))
vi.mock('./save-android-attachment', () => ({
  saveAndroidAttachment: async (file: { name: string }) => ({
    uri: `content://media/external/downloads/${file.name}`,
    name: file.name,
    ...(file.name === 'custom.APK' ? { folderUri: 'content://storage/tree/custom' } : {}),
    mime: file.name === 'package.bin' ? 'application/vnd.android.package-archive' : 'text/csv'
  })
}))
// The handoff downloads into the cache and hands the file to saveAttachment, as on a phone.
vi.mock('../host-file-handoff/native-host-file-handoff', () => ({
  createNativeHostFileHandoff: (options: {
    saveAttachment: (uri: string, file: { name: string }, request: unknown) => Promise<void>
  }) => ({
    open: async (request: { attachmentPath: string }) => {
      const name = request.attachmentPath.split('/').pop() ?? ''
      await options.saveAttachment(`content://cache/${name}`, { name }, request)
    },
    cancel: () => {}
  })
}))

const { createNativeFileSharer } = await import('./native-file-share')

const STORE = '/Users/me/.apimes/agent-session-attachments/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed'

describe('native.file.share openSaved', () => {
  beforeEach(() => {
    opened.length = 0
  })

  it('never sends a saved Android package to a file viewer, by extension or MIME type', async () => {
    const sharer = createNativeFileSharer(
      () => null,
      () => true
    )
    for (const name of ['custom.APK', 'package.bin']) {
      const attachmentPath = `${STORE}/${name}`
      await sharer.serve({ action: 'open', attachmentPath })
      await sharer.serve({ action: 'openSaved', attachmentPath })
    }
    expect(opened).toEqual(['content://storage/tree/custom', 'Download/APIMes'])
  })

  it('opens only an attachment this shell saved, in Download/APIMes', async () => {
    const sharer = createNativeFileSharer(
      () => null,
      () => true
    )
    const report = `${STORE}/report.csv`
    await expect(
      sharer.serve({ action: 'openSaved', attachmentPath: report })
    ).rejects.toMatchObject({ code: 'native_file_not_saved' })

    await sharer.serve({ action: 'open', attachmentPath: report })
    await sharer.serve({ action: 'openSaved', attachmentPath: report })
    expect(opened).toEqual(['content://media/external/downloads/report.csv|report.csv|text/csv'])

    // Saved through another computer: a different file as far as Open is concerned.
    await expect(
      sharer.serve({ action: 'openSaved', attachmentPath: report, executionHost: 'runtime:other' })
    ).rejects.toMatchObject({ code: 'native_file_not_saved' })
  })
})
