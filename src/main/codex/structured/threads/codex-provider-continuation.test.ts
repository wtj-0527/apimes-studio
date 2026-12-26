import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../../shared/branding/apimes-fork-mode'
import { openCodexThread } from './codex-structured-thread-open'

import { portableHistory } from './codex-portable-history'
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

it('retries the original after interruption and resumes the renamed provider twice without copying again', async () => {
  const launch = {
    cwd: 'workspace',
    codexHome: 'home',
    resumeThreadId: 'original',
    configRead: { config: { model_provider: 'apimes' } }
  }
  const controller = new AbortController()
  let copies = 0
  const server = {
    async request(method: string, params?: Record<string, unknown>) {
      const id = params?.threadId
      if (method === 'thread/read') {
        if (id === 'original') {
          return { thread: { id, modelProvider: 'mes_apimes', path: 'unreadable' } }
        }
        return {
          thread: { id, modelProvider: 'apimes', forkedFromId: 'original', path: 'unreadable' }
        }
      }
      if (method === 'thread/fork' && id === 'original' && params?.modelProvider === 'apimes') {
        copies++
        return { thread: { id: 'continued', modelProvider: 'apimes' } }
      }
      if (method === 'thread/resume' && id === 'continued') {
        return { thread: { id, modelProvider: 'apimes' } }
      }
      throw new Error('Unexpected conversation')
    }
  }
  const interrupted = openCodexThread(server, launch, null, controller.signal)
  controller.abort()
  await expect(interrupted).rejects.toMatchObject({ name: 'AbortError' })
  expect(copies).toBe(0)
  const next = await openCodexThread(server, launch, null)
  expect(next.forkedFrom).toBe('original')
  for (let i = 0; i < 2; i++) {
    const cold = await openCodexThread(server, { ...launch, resumeThreadId: next.threadId }, null)
    expect(cold.threadId).toBe('continued')
    expect(cold.forkedFrom).toBeUndefined()
  }
  expect(copies).toBe(1)
})

it('bounds encrypted checkpoints and refuses an oversized latest turn before creating a thread', async () => {
  const home = await mkdtemp(join(tmpdir(), 'codex-route-'))
  try {
    await mkdir(join(home, 'sessions'))
    const path = join(home, 'sessions', 'test.jsonl')
    const launch = {
      cwd: home,
      codexHome: home,
      resumeThreadId: 'original',
      configRead: { config: { model_provider: 'apimes', model_context_window: 4096 } }
    }
    const message = (text: string) => ({
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text }]
    })
    const checkpoint = {
      type: 'compacted',
      payload: {
        message: 'summary',
        replacement_history: [{ type: 'compaction', encrypted_content: 'old' }]
      }
    }
    const started = { type: 'event_msg', payload: { type: 'task_started' } }
    const save = async (text: string) =>
      writeFile(
        path,
        [
          { type: 'session_meta', payload: { id: 'original' } },
          started,
          { type: 'response_item', payload: message('x'.repeat(5000)) },
          checkpoint,
          started,
          { type: 'response_item', payload: message(text) },
          { type: 'response_item', payload: { type: 'function_call', call_id: 'unfinished' } }
        ]
          .map((row) => JSON.stringify(row))
          .join('\n')
      )
    let created = 0
    const server = {
      async request(method: string, params?: Record<string, unknown>) {
        if (method === 'thread/read') {
          return { thread: { id: 'original', modelProvider: 'openai', path } }
        }
        expect(params?.history).toEqual([
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'summary' }]
          },
          message('recent')
        ])
        created++
        return { thread: { id: 'new', modelProvider: 'apimes' } }
      }
    }
    await save('x'.repeat(5000))
    await expect(openCodexThread(server, launch, null)).rejects.toMatchObject({
      reason: 'codexProviderHistoryUnavailable'
    })
    expect(created).toBe(0)
    await save('recent')
    await expect(openCodexThread(server, launch, null)).resolves.toMatchObject({
      forkedFrom: 'original'
    })
    expect(created).toBe(1)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

it.each(['latest', 'earlier', 'tool'])(
  'retains text around an oversized %s image',
  async (location) => {
    const home = await mkdtemp(join(tmpdir(), 'codex-route-'))
    try {
      await mkdir(join(home, 'sessions'))
      const path = join(home, 'sessions', 'test.jsonl')
      const image = {
        type: 'input_image',
        image_url: `data:image/png;base64,${'A'.repeat(90000)}`
      }
      const small = { type: 'input_image', image_url: 'data:image/png;base64,AAAA' }
      const omitted = { type: 'input_text', text: '[Image omitted from chat history]' }
      const started = { type: 'event_msg', payload: { type: 'task_started' } }
      const text = (value: string) => ({ type: 'input_text', text: value })
      const message = (value: string) => ({
        type: 'message',
        role: 'user',
        content: [text(value), small, ...(location === value ? [image] : [])]
      })
      const call = { type: 'function_call', call_id: 'pair' }
      const result = {
        type: 'function_call_output',
        call_id: 'pair',
        output: [text('result'), ...(location === 'tool' ? [image] : [])]
      }
      const response = (payload: unknown) => ({ type: 'response_item', payload })
      await writeFile(
        path,
        [
          { type: 'session_meta', payload: { id: 'original' } },
          started,
          response(message('earlier')),
          started,
          response(message('latest')),
          response(call),
          response(result)
        ]
          .map((row) => JSON.stringify(row))
          .join('\n')
      )
      const history = await portableHistory(home, path, 'original', {})
      expect(history).toEqual([
        {
          type: 'message',
          role: 'user',
          content: [text('earlier'), small, ...(location === 'earlier' ? [omitted] : [])]
        },
        {
          type: 'message',
          role: 'user',
          content: [text('latest'), small, ...(location === 'latest' ? [omitted] : [])]
        },
        call,
        {
          type: 'function_call_output',
          call_id: 'pair',
          output: [text('result'), ...(location === 'tool' ? [omitted] : [])]
        }
      ])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  }
)
