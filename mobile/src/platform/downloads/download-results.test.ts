import { expect, it, vi } from 'vitest'
const store = vi.hoisted(() => new Map<string, string>())
const provider = vi.hoisted(() => new Map<string, string>())
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (id: string) => store.get(id) ?? null,
    setItem: async (id: string, value: string) => store.set(id, value),
    removeItem: async (id: string) => store.delete(id),
    getAllKeys: async () => [...store.keys()],
    multiRemove: async (keys: string[]) => keys.forEach((k) => store.delete(k))
  }
}))
vi.mock('../../../modules/apimes-mobile-web-shell/src/index', () => ({
  savedFileStatus: async (uri: string) => provider.get(uri) ?? 'missing'
}))
const path = '/store/测试包.apk'
it('keeps provider URIs across restart, distinguishes denied from deleted, and forgets only the unpaired host', async () => {
  const downloads = await import('./download-results')
  const folderUri = 'content://storage/tree/primary%3ADownload'
  const custom = {
    folderUri,
    uri: `${folderUri}/document/${encodeURIComponent('primary:Download/测试包 (1).apk')}`
  }
  const media = { uri: 'content://media/external/downloads/42' }
  for (const [hostId, file] of [
    ['one', custom],
    ['two', media]
  ] as const) {
    provider.set(file.uri, 'readable')
    await downloads.rememberDownload(
      { hostId, key: path },
      { ...file, name: '测试包.apk', mime: 'application/octet-stream' }
    )
  }
  vi.resetModules()
  const { savedDownload, forgetDownloads } = await import('./download-results')
  expect((await savedDownload('one', path, path)).file).toMatchObject({
    ...custom,
    name: '测试包.apk'
  })
  expect((await savedDownload('two', path, path)).file).toMatchObject(media)
  provider.set(custom.uri, 'denied')
  expect((await savedDownload('one', path, path)).status).toBe('denied')
  const { removeHostDownloads } = await import('./host-removal')
  removeHostDownloads('two', { keepSaved: true })
  await vi.dynamicImportSettled()
  expect((await savedDownload('two', path, path)).file).toMatchObject(media)
  await forgetDownloads('two')
  expect((await savedDownload('two', path, path)).status).toBe('unrecorded')
  provider.delete(custom.uri)
  expect((await savedDownload('one', path, path)).status).toBe('missing')
  expect((await savedDownload('one', path, path)).status).toBe('unrecorded')
})
