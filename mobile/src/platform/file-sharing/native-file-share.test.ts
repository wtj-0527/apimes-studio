import { beforeEach, describe, expect, it, vi } from 'vitest'

const opened: string[] = []
const installed: string[] = []
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }))
vi.mock('../../../modules/apimes-mobile-web-shell/src/index', () => ({
  installApk: async (uri: string) => void installed.push(uri),
  openSavedFile: async (uri: string, name: string, mime: string) =>
    void opened.push(`${uri}|${name}|${mime}`),
  shareFile: async () => {}
}))
vi.mock('./save-android-attachment', () => ({
  saveAndroidAttachment: async (file: { name: string }) => ({
    uri: `content://media/external/downloads/${file.name}`,
    name: file.name,
    mime: 'text/csv'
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
    installed.length = 0
  })

  it('opens only an attachment this shell saved, in Download/APIMes, and reinstalls a saved APK', async () => {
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

    const apk = `${STORE}/app.apk`
    await sharer.serve({ action: 'open', attachmentPath: apk })
    await sharer.serve({ action: 'openSaved', attachmentPath: apk })
    expect(installed).toEqual(['content://cache/app.apk', 'content://cache/app.apk'])
  })
})
