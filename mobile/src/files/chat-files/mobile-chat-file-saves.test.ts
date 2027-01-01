import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

type Save = { path: string; content: Uint8Array }
const host = vi.hoisted(() => ({
  save: async (_client: unknown, _request: Save): Promise<unknown> => ({}),
  offers: async (): Promise<boolean> => true,
  versions: async (): Promise<unknown[]> => []
}))
vi.mock('./mobile-chat-file-client', () => ({
  saveMobileChatFile: (client: unknown, request: Save) => host.save(client, request),
  hostOffersChatFiles: () => host.offers(),
  listMobileChatFileVersions: () => host.versions(),
  mobileChatFileEraOf: () => 'era'
}))
import { encodeDeviceStoreValue } from '../../device-store/device-store-value-codec'
import { getDocumentEditDraftSnapshot } from '../../drafts/document-edit-draft-rows'
import { publishPageDeviceStore } from '../../mobile-web-shell/bridge/page-storage/page-device-store'
import {
  askMobileChatFile,
  closeMobileChatFile,
  flushMobileChatFilesOf,
  heldMobileChatFile,
  noteMobileChatFilesOf,
  openMobileChatFile,
  openMobileChatFileWithDraft
} from './mobile-chat-file-saves'

function phone(state = 'connected') {
  const listeners = new Set<(state: string) => void>()
  const connection = {
    state,
    getState: () => connection.state,
    onStateChange: (listener: (state: string) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    move: (next: string) => {
      connection.state = next
      listeners.forEach((listener) => listener(next))
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the queue only reads the connection's state.
  return Object.assign(connection, { client: connection as unknown as RpcClient })
}

let saved: [unknown, string, string][] = []
beforeEach(() => {
  vi.useFakeTimers()
  saved = []
  host.offers = async () => true
  host.versions = async () => []
  host.save = async (client, { path, content }) => {
    saved.push([client, path, new TextDecoder().decode(content)])
    return { status: 'saved', revision: saved.length }
  }
})
afterEach(() => vi.useRealTimers())

const open = (path: string, client: RpcClient) =>
  openMobileChatFile({ draftKey: `draft ${path}`, path, client, hostText: 'one', draft: null })

it('saves what was typed before the page was left and the connection lost, on the next connection', async () => {
  const first = phone()
  const editing = open('/a', first.client)
  editing.edit('two')
  first.move('disconnected')
  closeMobileChatFile('draft /a')
  await vi.advanceTimersByTimeAsync(5_000)
  expect(saved).toEqual([])
  const second = phone()
  expect(open('/a', second.client).read().text).toBe('two')
  closeMobileChatFile('draft /a')
  await vi.advanceTimersByTimeAsync(0)
  expect(saved).toEqual([[second.client, '/a', 'two']])
})

it('sends a chat’s message after its own files are saved, whatever another chat’s are waiting for', async () => {
  const { client } = phone()
  const mine = open('/mine', client)
  const theirs = open('/theirs', client)
  const stops = [
    noteMobileChatFilesOf('mine', (path) => path === '/mine'),
    noteMobileChatFilesOf('theirs', (path) => path === '/theirs')
  ]
  theirs.edit('theirs 2')
  expect(flushMobileChatFilesOf('mine', client)).toBeNull()
  mine.edit('mine 2')
  await flushMobileChatFilesOf('mine', client)
  expect(saved.map(([, path, text]) => [path, text])).toEqual([['/mine', 'mine 2']])
  await flushMobileChatFilesOf('theirs', client)
  expect(saved).toHaveLength(2)
  stops.forEach((stop) => stop())
  closeMobileChatFile('draft /mine')
  closeMobileChatFile('draft /theirs')
})

it('holds an undone edit whose answer was lost, until the person picks over someone else’s newer one', async () => {
  // The chat's computer: B landed, then someone else wrote C over it, and B's answer never came.
  const connection = phone()
  const { client } = connection
  let chat = 'A'
  host.save = async (_client, { content }) => {
    const text = new TextDecoder().decode(content)
    saved.push([client, '/undone', text])
    if (saved.length === 1) {
      return new Promise((_resolve, reject) => {
        lose = () => {
          chat = 'C'
          connection.move('disconnected')
          reject(new Error('connection lost'))
        }
      })
    }
    return { status: 'conflict', revision: 2, by: { by: 'host' } }
  }
  let lose = (): void => {}
  const editing = openMobileChatFile({
    draftKey: 'draft /undone',
    path: '/undone',
    client,
    hostText: 'A',
    draft: null
  })
  editing.edit('B')
  void editing.flush()
  await vi.advanceTimersByTimeAsync(0)
  editing.edit('A')
  lose()
  closeMobileChatFile('draft /undone')
  await vi.advanceTimersByTimeAsync(5_000)
  connection.move('connected')
  await vi.advanceTimersByTimeAsync(60_000)

  expect(saved.map(([, , text]) => text)).toEqual(['B', 'A'])
  expect(chat).toBe('C')
  expect(heldMobileChatFile('draft /undone', client)).toBe(editing)
  expect(editing.read()).toMatchObject({
    text: 'A',
    unsaved: true,
    status: { state: 'conflict' }
  })
  expect(getDocumentEditDraftSnapshot('draft /undone')).toMatchObject({
    content: 'A',
    unresolved: true
  })

  expect(await editing.takeLatest(async () => chat)).toBe('failed')
  host.save = async () => ({ status: 'saved', revision: 3 })
  expect(await editing.takeLatest(async () => chat)).toBe('taken')
  expect(editing.read()).toMatchObject({ text: 'C', unsaved: false })
  closeMobileChatFile('draft /undone')
  await vi.advanceTimersByTimeAsync(0)
  expect(heldMobileChatFile('draft /undone', client)).toBeNull()
})

it('takes only its computer’s own word for a file that can be edited', async () => {
  const { client } = phone()
  expect(await askMobileChatFile(client, '/a')).toBe('original')
  host.versions = async () => [{ revision: 0, at: 1, size: 1, by: { by: 'sent' }, current: true }]
  expect(await askMobileChatFile(client, '/a')).toBe('yes')
  host.versions = async () => {
    throw new Error('timed out')
  }
  expect(await askMobileChatFile(client, '/a')).toBe('unchecked')
  host.offers = async () => false
  expect(await askMobileChatFile(client, '/a')).toBe('host')
})

it('opens no file for editing while this phone’s own draft of it can’t be read', async () => {
  const draft = { content: 'typed before', baseHash: 'x', savedAt: 1 }
  const kept = encodeDeviceStoreValue(draft)
  let stored: string | null = kept
  let isAway = true
  publishPageDeviceStore({
    available: () => true,
    read: async () => (isAway ? { status: 'unavailable' } : { status: 'ok', values: [stored] }),
    write: async (_table, [op]) => {
      stored = op!.value
      return { written: true }
    }
  })
  const { client } = phone('disconnected')
  const onOpen = vi.fn()
  const live = () => ({ client, hostText: 'one', editable: true })
  const stopFirst = openMobileChatFileWithDraft('draft /away', '/away', live, onOpen)
  await vi.advanceTimersByTimeAsync(25_000)
  stopFirst()
  const stop = openMobileChatFileWithDraft('draft /away', '/away', live, onOpen)
  expect([onOpen.mock.calls.length, stored]).toEqual([0, kept])
  isAway = false
  await vi.advanceTimersByTimeAsync(25_000)
  expect(onOpen).toHaveBeenCalledTimes(1)
  expect(onOpen.mock.calls[0]![0].read()).toMatchObject({ text: 'typed before', unsaved: true })
  expect(stored).not.toBeNull()
  stop()
  publishPageDeviceStore(null)
})
