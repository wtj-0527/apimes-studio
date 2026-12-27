import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runCliMain } from '../cli-main'
import { RuntimeClient } from '../runtime/client'

// Upstream syncs replace the command specs; these flags are ours and must keep reaching their handlers.
const SESSION_ID = '55555555-5555-4555-8555-555555555555'
let dir = ''
let calls: { method: string; params: unknown }[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'apimes-bot-flags-'))
  calls = []
  vi.stubEnv('APIMES_STUDIO_AGENT_SESSION_ID', SESSION_ID)
  for (const name of [
    'APIMES_STUDIO_ENVIRONMENT',
    'APIMES_STUDIO_PAIRING_CODE',
    'APIMES_STUDIO_TERMINAL_HANDLE'
  ]) {
    vi.stubEnv(name, undefined)
  }
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const results: Record<string, unknown> = {
    'connector.chatFiles': { uploadId: 'U1', files: 1 },
    'bots.list': { bots: [{ id: 'B1', name: 'Scout' }] },
    'bots.outboundApproval.set': { github: true }
  }
  vi.spyOn(RuntimeClient.prototype, 'call').mockImplementation(async (method, params) => {
    calls.push({ method, params })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each stub holds the fields its handler reads.
    const result = results[method] as never
    return { id: '1', ok: true, result, _meta: { runtimeId: 'test' } }
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  process.exitCode = 0
  rmSync(dir, { recursive: true, force: true })
})

it('sends a file to the bot chat through bot reply --chat --file', async () => {
  writeFileSync(join(dir, 'report.txt'), 'hello')

  await runCliMain(['bot', 'reply', '--chat', '--file', 'report.txt', '--text', 'Done'], dir)

  expect(calls).toEqual([
    {
      method: 'connector.chatFiles',
      params: {
        sessionId: SESSION_ID,
        action: { kind: 'start', name: 'report.txt', byteLength: 5 }
      }
    },
    {
      method: 'connector.chatFiles',
      params: {
        sessionId: SESSION_ID,
        action: { kind: 'append', uploadId: 'U1', offset: 0, contentBase64: 'aGVsbG8=' }
      }
    },
    {
      method: 'connector.chatFiles',
      params: {
        sessionId: SESSION_ID,
        action: { kind: 'send', uploads: ['U1'], text: 'Done', replyId: expect.any(String) }
      }
    }
  ])
})

it('turns on GitHub write approval through bot set --approve-outbound', async () => {
  await runCliMain(['bot', 'set', '--bot', 'Scout', '--approve-outbound', 'github'], dir)

  expect(calls.at(-1)).toEqual({
    method: 'bots.outboundApproval.set',
    params: { botId: 'B1', github: true }
  })
})
