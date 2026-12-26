import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { errorResponse, successResponse } from '../../main/runtime/rpc/responses/rpc-response'
import { AGENT_SESSION_RESTART_CONTINUATION_NOTE } from '../agent-session/lifecycle/stopping/agent-session-restart-continuation'
import { isRecoverableRemoteRuntimeConnectionError } from '../remote-runtime/remote-runtime-client-error-classification'
import { REMOTE_RUNTIME_UNREACHABLE_RE } from '../remote-runtime/remote-runtime-connection-hint'
import { brandAppSentences, brandResultReasons } from './apimes-app-sentences'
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
})
