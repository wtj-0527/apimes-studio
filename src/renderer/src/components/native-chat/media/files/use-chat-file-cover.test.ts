import { afterEach, expect, it, vi } from 'vitest'

const host = vi.hoisted(() => {
  const calls: string[] = []
  return { covers: true, calls, answer: async (_path: string): Promise<unknown> => ({}) }
})
vi.mock('@/runtime/rpc/compatibility/runtime-capability-proof', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runtimeEnvironmentSupportsCapability: async () => host.covers
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  callRuntimeRpc: async (_target: unknown, method: string, params: { path: string }) => {
    host.calls.push(method)
    return method === 'agentSessionAttachment.cover'
      ? host.answer(params.path)
      : Promise.reject(new Error('unknown size'))
  }
}))
import { loadChatFileCover } from './use-chat-file-cover'

const TARGET = { kind: 'environment', environmentId: 'mini' } as const
const path = (n: number): string => `/data/agent-session-attachments/u${n}/photo.png`
const load = (n: number, signal = new AbortController().signal) =>
  loadChatFileCover(`k${n}`, path(n), TARGET, 0, signal)

afterEach(() => {
  host.covers = true
  host.calls = []
  host.answer = async () => ({})
})

it('never reads a picture whole unasked: not from an older host, of unknown size or without a cover', async () => {
  host.covers = false
  expect(await load(1)).toEqual({})
  expect(host.calls).toEqual([])
  host.covers = true
  expect(await load(2)).toEqual({})
  expect(host.calls.filter((method) => /read(Text)?Chunk|readBytes/i.test(method))).toEqual([])
})

it('asks for none that scrolled past while it waited', async () => {
  const answers: (() => void)[] = []
  const asked: string[] = []
  host.answer = (asking) => {
    asked.push(asking)
    return new Promise((resolve) => answers.push(() => resolve({})))
  }
  const first = [load(10), load(11)]
  const past = new AbortController()
  const skipped = load(12, past.signal).catch(() => 'skipped')
  await vi.waitFor(() => expect(answers).toHaveLength(2))
  past.abort()
  expect(await skipped).toBe('skipped')
  answers.forEach((answer) => answer())
  await Promise.all(first)
  expect(asked).toEqual([path(10), path(11)])
})
