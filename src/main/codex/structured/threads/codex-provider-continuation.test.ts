import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../../shared/branding/apimes-fork-mode'
import { openCodexThread } from './codex-structured-thread-open'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

it('continues on the chosen account without replaying ciphertext or rolled-back turns', async () => {
  const home = await mkdtemp(join(tmpdir(), 'codex-route-'))
  try {
    const sessions = join(home, 'sessions')
    await mkdir(sessions)
    const path = join(sessions, 'test.jsonl')
    const rows = `${[
      { type: 'session_meta', payload: { id: 'original' } },
      { type: 'event_msg', payload: { type: 'task_started' } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [] } },
      { type: 'response_item', payload: { type: 'reasoning', encrypted_content: 'opaque' } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [] } },
      { type: 'event_msg', payload: { type: 'task_started' } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [] } },
      { type: 'event_msg', payload: { type: 'thread_rolled_back', num_turns: 1 } }
    ]
      .map((row) => JSON.stringify(row))
      .join('\n')}\n`
    await writeFile(path, rows)
    for (const [source, target] of [
      ['mes_apimes', 'apimes'],
      ['openai', 'apimes'],
      ['apimes', 'openai']
    ] as const) {
      const server = {
        async request(method: string, params?: Record<string, unknown>) {
          if (method === 'thread/read') {
            return { thread: { id: 'original', path, modelProvider: source } }
          }
          if (method === 'config/read') {
            return { config: { model_provider: target === 'openai' ? null : target } }
          }
          if (
            method === 'thread/resume' &&
            params?.threadId === '' &&
            params.modelProvider === target
          ) {
            expect(params.history).toEqual([
              { type: 'message', role: 'user', content: [] },
              { type: 'message', role: 'assistant', content: [] }
            ])
            return { thread: { id: 'continued', modelProvider: target } }
          }
          throw new Error('Wrong provider or thread')
        }
      }
      const opened = await openCodexThread(
        server,
        { cwd: home, codexHome: home, resumeThreadId: 'original' },
        null
      )
      expect(opened).toMatchObject({ threadId: 'continued', forkedFrom: 'original' })
    }
    expect(await readFile(path, 'utf8')).toBe(rows)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
