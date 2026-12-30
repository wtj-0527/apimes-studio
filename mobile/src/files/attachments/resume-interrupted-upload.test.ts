import { expect, it } from 'vitest'
import * as z from 'zod'
import { LogicalClientCutoverError } from '../../transport/connection/logical-client-cutover-error'
import type { RpcResponse } from '../../transport/rpc/rpc-wire-types'
import { uploadStagedChatFile } from './mobile-agent-session-attachment-upload'
import { resumeInterruptedUpload } from './resume-interrupted-upload'

const chunkSchema = z.object({ offset: z.number(), contentBase64: z.string() })
const FILE = Buffer.from(Array.from({ length: 600_000 }, (_, i) => i % 251))

/** A computer that keeps the bytes it confirmed while `fail` decides what happens to each chunk's reply. */
function computer(fail: (chunk: number) => Error | string | undefined) {
  let stored = Buffer.alloc(0)
  let chunks = 0
  const resumedFrom: number[] = []
  const reply = (result: unknown): RpcResponse => ({
    id: '1',
    ok: true,
    result,
    _meta: { runtimeId: 'pc' }
  })
  const sendRequest = async (method: string, params?: unknown): Promise<RpcResponse> => {
    if (method === 'agentSessionAttachment.uploadStart') {
      resumedFrom.push(stored.length)
      return reply({ uploadId: 'upload', receivedBytes: stored.length })
    }
    if (method === 'agentSessionAttachment.uploadCommit') {
      return reply({ path: '/stored', name: 'a.bin', byteLength: stored.length })
    }
    const { offset, contentBase64 } = chunkSchema.parse(params)
    const failure = fail(++chunks)
    if (typeof failure === 'string') {
      return {
        id: '1',
        ok: false,
        error: { code: 'error', message: failure },
        _meta: { runtimeId: 'pc' }
      }
    }
    if (offset !== stored.length) {
      throw new Error(`gap at ${offset}, holding ${stored.length}`)
    }
    stored = Buffer.concat([stored, Buffer.from(contentBase64, 'base64')])
    if (failure) {
      throw failure
    }
    return reply({ receivedBytes: stored.length })
  }
  return { sendRequest, resumedFrom, bytes: () => stored }
}

function upload(host: ReturnType<typeof computer>, pipelined = false) {
  let confirmed = 0
  return resumeInterruptedUpload(
    () =>
      uploadStagedChatFile(host, {
        sessionId: 'chat',
        name: 'a.bin',
        key: 'key',
        size: FILE.length,
        resume: true,
        pipelined,
        previous: confirmed,
        read: async (offset, size) => FILE.subarray(offset, offset + size).toString('base64'),
        progress: (bytes) => {
          confirmed = bytes
        },
        cancelled: () => false
      }),
    {
      confirmed: () => confirmed,
      active: () => true,
      onInterrupted: () => {},
      wait: async () => {}
    }
  )
}

it('continues from the byte the computer holds when the route changes and the reply is lost', async () => {
  const host = computer((chunk) =>
    chunk === 1 ? new LogicalClientCutoverError(new Error('Client closed')) : undefined
  )
  await upload(host)
  expect(host.resumedFrom).toEqual([0, 393_216])
  expect(host.bytes().equals(FILE)).toBe(true)
})

it('keeps every byte once when parallel chunks and then the last chunk lose their replies', async () => {
  const lost = new LogicalClientCutoverError(new Error('Client closed'))
  let host: ReturnType<typeof computer>
  let lastReplyLost = false
  host = computer((chunk) => {
    if (chunk === 2 || chunk === 4) {
      return lost
    }
    // The bytes are kept before the reply is lost, so this is judged on the chunk about to land.
    if (!lastReplyLost && FILE.length - host.bytes().length <= 131_072) {
      lastReplyLost = true
      return lost
    }
    return undefined
  })
  await upload(host, true)
  expect(host.resumedFrom[0]).toBe(0)
  expect(host.resumedFrom.length).toBeGreaterThan(2)
  expect(host.bytes().equals(FILE)).toBe(true)
})

it('stops at a refusal from the computer, and gives up when no bytes get through', async () => {
  const refusing = computer(() => 'Attachment upload exceeded its declared size')
  await expect(upload(refusing)).rejects.toThrow('exceeded its declared size')
  expect(refusing.resumedFrom).toEqual([0])

  let sent = 0
  const silent = computer(() => undefined)
  const dead = {
    ...silent,
    sendRequest: async () => {
      sent += 1
      throw new Error('Request timed out')
    }
  }
  await expect(upload(dead)).rejects.toThrow('Request timed out')
  expect(sent).toBe(4)
})
