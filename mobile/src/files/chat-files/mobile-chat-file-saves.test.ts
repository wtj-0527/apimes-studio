import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

type Save = { path: string; content: Uint8Array }
const host = vi.hoisted(() => ({
  save: async (_client: unknown, _request: Save): Promise<unknown> => ({})
}))
vi.mock('./mobile-chat-file-client', () => ({
  saveMobileChatFile: (client: unknown, request: Save) => host.save(client, request),
  listMobileChatFileVersions: async () => []
}))
import {
  closeMobileChatFile,
  flushMobileChatFilesOf,
  noteMobileChatFilesOf,
  openMobileChatFile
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
