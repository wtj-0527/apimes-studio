import { expect, it, vi } from 'vitest'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

type Copy = { bytes: Buffer; name: string }
const phone = vi.hoisted(() => ({
  store: new Map<string, string>(),
  copies: new Map<string, Copy>(),
  reads: 0
}))
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (id: string) => phone.store.get(id) ?? null,
    setItem: async (id: string, value: string) => phone.store.set(id, value),
    removeItem: async (id: string) => phone.store.delete(id)
  }
}))
vi.mock('../../../modules/apimes-mobile-web-shell/src/index', () => ({
  savedFileStatus: async (uri: string, size = -1) => {
    const copy = phone.copies.get(uri)
    return copy && copy.bytes.length >= size ? 'readable' : 'missing'
  },
  findSavedCopies: async () =>
    Array.from(phone.copies, ([uri, { bytes }]) => ({ uri, size: bytes.length, mime: 'text/csv' })),
  savedFileHasBytes: async (uri: string, offset: number, base64: string) => {
    const expected = Buffer.from(base64, 'base64')
    return phone.copies
      .get(uri)!
      .bytes.subarray(offset, offset + expected.length)
      .equals(expected)
  }
}))
vi.mock('../file-sharing/save-android-attachment', () => ({
  readAndroidSaveFolder: async () => null
}))
vi.mock('./download-file', () => ({
  downloadKey: (hostId: string, request: { attachmentPath: string }) =>
    JSON.stringify([hostId, request.attachmentPath])
}))
vi.mock('../host-file-handoff/native-host-file-handoff', () => ({
  hostFileRequestPath: (request: { attachmentPath: string }) => request.attachmentPath
}))
vi.mock('../../worktree/execution-hosts/execution-host-scoped-rpc-client', () => ({}))
const computer = Buffer.alloc(300_000, 'row,1\n')
vi.mock('../../files/attachments/mobile-chat-attachment-read', () => ({
  createMobileChatAttachmentReader:
    () =>
    async ({ offset, length }: { offset: number; length: number }) => {
      phone.reads++
      const bytes = computer.subarray(offset, offset + length)
      return {
        snapshot: 'a'.repeat(64),
        size: computer.length,
        contentBase64: bytes.toString('base64'),
        bytesRead: bytes.length,
        eof: offset + bytes.length === computer.length
      }
    }
}))

const request = { attachmentPath: '/store/report.csv' }
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the connection state is read; the reader is faked.
const client = { getState: () => 'connected' } as unknown as RpcClient

it('finds a saved file whose record was lost, but never a same-named different or shortened one', async () => {
  const { locateDownload } = await import('./locate-download')
  const edited = Buffer.from(computer)
  edited[edited.length - 1] = 0
  phone.copies.set('content://downloads/1', { name: 'report.csv', bytes: edited })
  phone.copies.set('content://downloads/2', {
    name: 'report (1).csv',
    bytes: computer.subarray(0, 1000)
  })
  expect((await locateDownload('pc', request, client)).file).toBeUndefined()
  const reads = phone.reads
  await locateDownload('pc', request, client)
  expect(phone.reads).toBe(reads)

  phone.copies.set('content://downloads/3', { name: 'report (2).csv', bytes: computer })
  expect((await locateDownload('pc', request, null)).file).toBeUndefined()
  expect((await locateDownload('pc', request, client)).file?.uri).toBe('content://downloads/3')
  // Recorded again, so it opens without the computer.
  expect((await locateDownload('pc', request, null)).file?.uri).toBe('content://downloads/3')

  phone.copies.set('content://downloads/3', { name: 'report (2).csv', bytes: Buffer.alloc(10) })
  expect((await locateDownload('pc', request, null)).file).toBeUndefined()
})
