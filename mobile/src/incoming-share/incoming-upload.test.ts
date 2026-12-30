import { expect, it, vi } from 'vitest'
import * as z from 'zod'
import {
  mobileNativeChatDraftDestination,
  readMobileNativeChatDraftInputs,
  updateMobileNativeChatDraftInputs
} from '../session/native-chat/composer/drafts/mobile-native-chat-draft-inputs'
import { RpcRefusedError } from '../transport/rpc/rpc-refused-error'
import type { RpcResponse } from '../transport/rpc/rpc-wire-types'
import { incomingUpload } from './incoming-upload'

vi.mock('../files/attachments/mobile-agent-image-fit', () => ({
  fitMobileAgentImage: async (image: { base64: string; mime?: string }) => image
}))
vi.mock('../session/native-chat/composer/drafts/mobile-native-chat-draft-persistence', () => ({
  saveMobileNativeChatDraft: () => {}
}))

const START = 'agentSessionAttachment.uploadStart'
const APPEND = 'agentSessionAttachment.uploadAppend'
const COMMIT = 'agentSessionAttachment.uploadCommit'
const ABORT = 'agentSessionAttachment.uploadAbort'
const SIZE = 6
const appendSchema = z.object({ offset: z.number(), contentBase64: z.string() })

/** A computer that already holds `held` bytes and answers `slow` only when told to. */
function computer(held: number, slow?: string) {
  const calls: string[] = []
  const reached = Promise.withResolvers<void>()
  const answer = Promise.withResolvers<void>()
  const sendRequest = async (method: string, params?: unknown): Promise<RpcResponse> => {
    calls.push(method)
    if (method === slow) {
      reached.resolve()
      await answer.promise
    }
    let result: unknown = {}
    if (method === START) {
      result = { uploadId: 'upload', receivedBytes: held }
    } else if (method === APPEND) {
      const { offset, contentBase64 } = appendSchema.parse(params)
      result = { receivedBytes: offset + atob(contentBase64).length }
    } else if (method === COMMIT) {
      result = { path: '/stored', name: 'a.bin', byteLength: SIZE }
    }
    return { id: '1', ok: true, result, _meta: { runtimeId: 'pc' } }
  }
  return { sendRequest, calls, reached: reached.promise, answer: answer.resolve }
}

let chats = 0
function draft() {
  const owner = mobileNativeChatDraftDestination(`pc\0work\0chat-${++chats}`)
  const cards = () => {
    const { files, images } = readMobileNativeChatDraftInputs(owner.scope)
    return [...files, ...images].map(({ id, path }) => ({ id, path }))
  }
  const remove = () =>
    updateMobileNativeChatDraftInputs(owner, (input) => ({ ...input, files: [], images: [] }))
  const saved: number[] = []
  const attach = (host: Pick<ReturnType<typeof computer>, 'sendRequest'>, mime?: string) => {
    const upload = incomingUpload({
      owner,
      item: { key: 'file', name: 'a.bin', size: SIZE, mime },
      created: 1,
      sessionId: 'chat',
      sender: host,
      resume: true,
      pipelined: true,
      stopped: new AbortController().signal,
      retry: () => {},
      read: async (offset, size) => btoa('abcdef'.slice(offset, offset + size)),
      saveProgress: (bytes) => saved.push(bytes),
      report: () => {},
      t: (_key, text) => text
    })
    upload.begin()
    return upload.run()
  }
  return { cards, remove, attach, saved }
}

it.each([
  ['a resumed start that already holds every byte', SIZE, START, [START, ABORT]],
  ['the last chunk', 0, APPEND, [START, APPEND, ABORT]]
])('keeps a removed file out when %s is answered late', async (_name, held, slow, calls) => {
  const chat = draft()
  const host = computer(held, slow)
  const run = chat.attach(host)
  await host.reached
  const savedBefore = [...chat.saved]
  chat.remove()
  host.answer()
  await run
  expect(chat.cards()).toEqual([])
  expect(host.calls).toEqual(calls)
  expect(chat.saved).toEqual(savedBefore)
})

it('uploads the same file again after a removal, untouched by the first upload', async () => {
  const chat = draft()
  const first = computer(0, APPEND)
  const firstRun = chat.attach(first)
  await first.reached
  chat.remove()
  const second = computer(0, APPEND)
  const secondRun = chat.attach(second)
  await second.reached
  first.answer()
  await firstRun
  expect(first.calls).toEqual([START, APPEND, ABORT])
  expect(chat.cards()).toEqual([{ id: 'file', path: null }])
  second.answer()
  await secondRun
  expect(chat.cards()).toEqual([{ id: 'file', path: '/stored' }])
})

it('does not commit a removed image when its chunk is answered late', async () => {
  const chat = draft()
  const host = computer(0, APPEND)
  const run = chat.attach(host, 'image/png')
  await host.reached
  chat.remove()
  host.answer()
  await run
  expect(chat.cards()).toEqual([])
  expect(host.calls).toEqual([START, APPEND, ABORT])
})

it('stops waiting to retry as soon as the file is removed', async () => {
  vi.useFakeTimers()
  try {
    const chat = draft()
    let starts = 0
    const run = chat.attach({
      sendRequest: async () => {
        starts += 1
        throw new RpcRefusedError('error', 'Upload is busy')
      }
    })
    await vi.advanceTimersByTimeAsync(0)
    chat.remove()
    await run
    expect(starts).toBe(1)
    expect(chat.cards()).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})
