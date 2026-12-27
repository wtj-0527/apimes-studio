import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { errorResponse, successResponse } from '../../main/runtime/rpc/responses/rpc-response'
import { AGENT_SESSION_RESTART_CONTINUATION_NOTE } from '../agent-session/lifecycle/stopping/agent-session-restart-continuation'
import { isRecoverableRemoteRuntimeConnectionError } from '../remote-runtime/remote-runtime-client-error-classification'
import { REMOTE_RUNTIME_UNREACHABLE_RE } from '../remote-runtime/remote-runtime-connection-hint'
import { connectorOfferThreadNote } from '../bots/connectors/bot-connector-offer-thread-note'
import { brandAppSentences, brandResultReasons } from './apimes-app-sentences'
import catalog from './apimes-app-sentences.json'
import { setApimesUpstreamTestMode } from './apimes-fork-mode'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

const CLOSED = "The worker's chat was closed in Orca"
const row = { id: 'w', name: 'Orca 残留', title: CLOSED, resultId: null }

describe('reasons the host returns as data', () => {
  it('names the app in a failed worker’s stored reason', () => {
    const shown = "The worker's chat was closed in APIMes"
    const snapshot = { revision: 3, rows: [{ ...row, reason: CLOSED }] }
    const sent = successResponse('1', { runtimeId: 'r' }, snapshot)
    expect(sent.result).toEqual({ revision: 3, rows: [{ ...row, reason: shown }] })
    // The saved record itself is untouched.
    expect(snapshot.rows[0]?.reason).toBe(CLOSED)
    expect(brandResultReasons({ report: false, body: CLOSED }).body).toBe(shown)
  })

  it('keeps what people, agents and tools wrote', () => {
    const kept = {
      rows: [
        { ...row, resultId: 'msg_1', reason: CLOSED },
        { ...row, kind: 'agent', reason: CLOSED }
      ],
      report: true,
      body: CLOSED,
      reason: 'Removed Orca from /Applications/Orca.app and orca.dev',
      messages: [{ error: CLOSED }],
      blocks: [{ type: 'text', text: CLOSED }],
      item: { kind: 'message', text: CLOSED, code: 'orca_session_id' },
      file: { path: '/src/Orca.ts', content: `error: "${CLOSED}"` }
    }
    expect(brandResultReasons(kept)).toBe(kept)
  })

  it('renames only the app’s words around a variable', () => {
    expect(
      brandAppSentences(
        'Task Orca rename failed 3 times, so Orca will not retry it again (last error: Open Orca).'
      )
    ).toBe(
      'Task Orca rename failed 3 times, so APIMes will not retry it again (last error: Open Orca).'
    )
    expect(
      brandAppSentences(
        'Orca reached ws://Orca.local, but that host does not match this access link.'
      )
    ).toBe('APIMes reached ws://Orca.local, but that host does not match this access link.')
  })

  it('leaves sentences clients match to translate, and error codes', () => {
    const detail = 'Register /usr/local/bin/orca to use Orca from the terminal.'
    expect(brandResultReasons({ detail }).detail).toBe(detail)
    const note = { kind: 'status', text: AGENT_SESSION_RESTART_CONTINUATION_NOTE }
    expect(brandResultReasons(note)).toBe(note)
    // A dropped connection is still recognised once its message names the app.
    const dropped = brandResultReasons({ message: 'Remote Orca runtime closed the connection.' })
    expect(isRecoverableRemoteRuntimeConnectionError(dropped)).toBe(true)
    expect(REMOTE_RUNTIME_UNREACHABLE_RE.test(dropped.message)).toBe(true)
    expect(errorResponse('1', { runtimeId: 'r' }, 'orca_code', CLOSED).error.code).toBe('orca_code')
  })

  it('keeps what people and tools wrote in a reason field', () => {
    const kept = {
      message: 'Fix Orca login on Windows',
      error: "fatal: couldn't find remote ref wtj/Orca-fix\nhint: see Orca docs",
      detail: 'Review: Open Orca to test this, then merge Orca 2.'
    }
    expect(brandResultReasons(kept)).toBe(kept)
    expect(brandResultReasons({ error: `Orca notes say: ${CLOSED}` }).error).toBe(
      "Orca notes say: The worker's chat was closed in APIMes"
    )
  })

  it('keeps the line a connector cloud matches to add its Slack link', () => {
    const link = { source: 'slack' as const, bot: { kind: 'bot' as const, botId: 'b' } }
    const message = connectorOfferThreadNote('b', link, { botId: 'b', source: 'github' })
    expect(message).toContain('"Open Orca to connect GitHub."')
    const result = { shown: true, message }
    expect(successResponse('1', { runtimeId: 'r' }, result).result).toEqual(result)
  })

  it('returns a cyclic, very deep or unreadable result instead of failing', () => {
    const cyclic: { reason: string; self?: unknown; list: unknown[] } = { reason: CLOSED, list: [] }
    cyclic.self = cyclic
    cyclic.list.push(cyclic.list, cyclic)
    const sent = brandResultReasons(cyclic)
    expect(sent.reason).toBe("The worker's chat was closed in APIMes")
    expect(sent.self).toBe(cyclic)

    let deep: unknown = { reason: CLOSED }
    for (let level = 0; level < 100_000; level += 1) {
      deep = level % 2 ? [deep] : { next: deep }
    }
    expect(brandResultReasons(deep)).toBe(deep)

    const unreadable = {
      reason: CLOSED,
      get rows(): unknown {
        throw new Error('unreadable')
      }
    }
    expect(brandResultReasons(unreadable)).toBe(unreadable)
  })

  it('gives up quickly on long text that nearly matches a sentence', () => {
    // A backtracking pattern takes seconds or more here; a forward search well under 1 ms.
    const started = performance.now()
    for (const template of catalog.filter((text) => text.includes('{{}}'))) {
      const parts = template.split('{{}}')
      const middle = parts.slice(1, -1).join('x') || ' '
      const text = `${`${parts[0]}${middle.repeat(4_096)}`.slice(0, 4_090)} Orca`
      brandAppSentences(text)
    }
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})
