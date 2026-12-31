import { beforeEach, expect, it, vi } from 'vitest'
import type { RpcClient } from '../../../transport/rpc/rpc-client-contract'

const host = vi.hoisted(() => {
  const calls: string[] = []
  const size: { bytes: number | null } = { bytes: null }
  return { covers: true, size, calls, cover: async (_path: string): Promise<unknown> => ({}) }
})
vi.mock('../../../files/chat-files/mobile-chat-file-client', () => ({
  hostOffersChatFiles: async () => host.covers,
  readMobileChatFileCover: (_client: unknown, path: string) => {
    host.calls.push(`cover ${path}`)
    return host.cover(path)
  }
}))
vi.mock('../../../files/attachments/mobile-bot-file-downloads', () => ({
  mobileBotFileSize: async () => host.size.bytes
}))
vi.mock('./mobile-native-chat-image-preview', () => ({
  readHostChatImage: async (_source: unknown, path: string) => {
    host.calls.push(`original ${path}`)
    return 'data:image/png;base64,AA'
  }
}))
import { readMobileChatPicture } from './mobile-chat-picture-preview'

const path = (n: number): string =>
  `/data/agent-session-attachments/${String(n).repeat(8)}-1111-4111-8111-111111111111/photo.png`
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: every host call is mocked, so the client is only a cache key.
const client = (): RpcClient => ({}) as RpcClient
const source = { client: client(), worktreeId: 'w' }
const read = (n: number, signal = new AbortController().signal) =>
  readMobileChatPicture(source, path(n), 0, signal)

beforeEach(() => {
  source.client = client()
  Object.assign(host, { covers: true, size: { bytes: null }, calls: [], cover: async () => ({}) })
})

it('reads a chat’s picture whole only when opened, unless it is known to be small', async () => {
  host.covers = false
  const older = await read(1)
  expect(older?.uri).toBeNull()
  host.covers = true
  expect((await read(1))?.uri).toBeNull()
  host.size.bytes = 9_000_000
  expect((await read(2))?.uri).toBeNull()
  expect(host.calls).toEqual([`cover ${path(1)}`, `cover ${path(2)}`])
  expect(await older?.readOriginal?.(new AbortController().signal)).toContain('data:')
  host.size.bytes = 1_000
  expect((await read(3))?.uri).toContain('data:')
})

it('asks for no picture that left the screen while it waited its turn', async () => {
  const answers: (() => void)[] = []
  host.cover = () => new Promise((resolve) => answers.push(() => resolve({})))
  const first = [read(4), read(5)]
  await vi.waitFor(() => expect(answers).toHaveLength(2))
  const left = new AbortController()
  const skipped = read(6, left.signal)
  await new Promise((resolve) => setTimeout(resolve, 0))
  left.abort()
  expect(await skipped).toBeNull()
  answers.forEach((answer) => answer())
  await Promise.all(first)
  expect(host.calls).toEqual([`cover ${path(4)}`, `cover ${path(5)}`])
  // Back on the screen, it is asked for again.
  host.cover = async () => ({})
  expect(await read(6)).not.toBeNull()
  expect(host.calls).toContain(`cover ${path(6)}`)
})
