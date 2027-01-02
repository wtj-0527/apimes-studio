import { afterEach, expect, it, vi } from 'vitest'
import { AGENT_JOURNAL_THREAD_SCOPE } from '#shared/agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_CURRENT_REQUESTS_CLIENT_CAPABILITY } from '#shared/agent-session/requests/agent-session-current-requests-capability'
import { STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY } from '#shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { setStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  HOST_TEST_SESSION as SESSION,
  HOST_TEST_THREAD as THREAD,
  hostTestMessage,
  hostTestOperationId
} from '../../../../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { eventually } from '../../../../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../../../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { stageTarget } from '../../../../../native-chat/agent-session-wire/host/testing/structured-agent-session-staged-target.test-fixture'
import type { RpcContext } from '../../../core'
import { sendStructuredAgentSessionForClient } from './structured-agent-session-send-compatibility'

vi.mock(
  '#shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release',
  () => ({ isAgentSessionProviderSwitchReleased: () => true })
)

const SECRET = 'OLD_CONVERSATION_SECRET'
const claudeHome = { variable: 'CLAUDE_CONFIG_DIR', path: '/private-fixture/claude' } as const
const codexHome = { variable: 'CODEX_HOME', path: '/private-fixture/codex' } as const

let rig: QueuedMessageTestRig | undefined
afterEach(async () => {
  setStructuredAgentSessionHost(null)
  await rig?.dispose()
  rig = undefined
})

/** A Codex chat that has answered once. */
async function codexChat() {
  const current = await createQueuedMessageTestRig({
    restartable: true,
    hostDeps: {
      isProviderSwitchReleased: () => true,
      resolveSwitchAccountHome: async (agent) => (agent === 'codex' ? codexHome : claudeHome)
    }
  })
  rig = current
  setStructuredAgentSessionHost(current.host)
  const first = await current.workingSend()
  current
    .providerEvents()
    .appendItem(
      { provider: 'codex', threadId: THREAD, turnId: 'turn-first', ordinal: 1 },
      { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: SECRET }] },
      { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
  await current.host.flushStreamedEvents(SESSION)
  return { current, first }
}

const phone: Partial<RpcContext> = {
  clientKind: 'mobile',
  clientId: 'phone-1',
  clientCapabilities: [
    STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY,
    AGENT_SESSION_CURRENT_REQUESTS_CLIENT_CAPABILITY
  ]
}

/** What a released phone sends once an agent is picked: every text, commands included, as a message. */
function phoneSends(
  current: QueuedMessageTestRig,
  text: string,
  agent?: 'claude' | 'codex',
  context: Partial<RpcContext> = phone
) {
  const fields = {
    body: hostTestMessage(text),
    ...(agent ? { delivery: 'queue-if-active' as const, targetSelection: { agent } } : {})
  }
  return sendStructuredAgentSessionForClient(
    {
      envelope: {
        ...current.envelope(fields, 'agentSession.send', hostTestOperationId()),
        expectedRuntimeFence: null
      },
      ...fields
    },
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a send to an ordinary chat reads only the caller's identity.
    { runtime: { parts: {} }, ...context } as unknown as RpcContext
  )
}

const dispatched = (current: QueuedMessageTestRig) =>
  current.dispatch.mock.calls.map(([input]) => JSON.stringify(input))

async function nextDispatch(current: QueuedMessageTestRig, count: number): Promise<string> {
  await eventually(() => expect(current.dispatch.mock.calls).toHaveLength(count))
  return dispatched(current).at(-1)!
}

it('clears the chat when /clear is the first message after picking Claude, and carries nothing over', async () => {
  const { current, first } = await codexChat()
  await current.settleAccepted(first, 'first')
  expect(await stageTarget(current, { agent: 'claude' })).toMatchObject({ ok: true })

  expect(await phoneSends(current, '/clear', 'claude')).toMatchObject({
    ok: true,
    value: { queued: { state: 'dispatched' } }
  })
  expect(current.store.getRecord(SESSION)).toMatchObject({
    conversationCommand: { command: 'clear', state: 'completed' },
    stagedTargetSelection: { agent: 'claude' }
  })
  expect(await current.drafts()).toEqual([])

  expect(await phoneSends(current, 'Fresh start', 'claude')).toMatchObject({ ok: true })
  const sent = await nextDispatch(current, 2)
  expect(current.store.getRecord(SESSION)?.provider).toBe('claude')
  expect(sent).toContain('Fresh start')
  expect(sent).not.toContain(SECRET)
  expect(dispatched(current).join()).not.toContain('/clear')
  // The old conversation stays in the chat's history.
  expect(
    JSON.stringify(await current.host.history({ sessionId: SESSION, direction: 'tail' }))
  ).toContain(SECRET)
})

it('drops the summary a finished switch carried when /clear follows it', async () => {
  const { current, first } = await codexChat()
  await current.settleAccepted(first, 'first')
  expect(await phoneSends(current, 'Go on', 'claude')).toMatchObject({ ok: true })
  expect(await nextDispatch(current, 2)).toContain(SECRET)
  await current.settleAccepted(current.dispatch.mock.calls[1]![0].clientMessageId, 'second')

  expect(await phoneSends(current, '/clear')).toMatchObject({ ok: true })
  expect(current.store.getRecord(SESSION)?.providerHandoff).toBeUndefined()
  // Back to the first agent: its own earlier conversation must not resume either.
  expect(await phoneSends(current, 'Fresh start', 'codex')).toMatchObject({ ok: true })
  const sent = await nextDispatch(current, 3)
  expect(sent).toContain('Fresh start')
  expect(sent).not.toContain(SECRET)
  expect(sent).not.toContain('Go on')
  expect(current.store.getRecord(SESSION)?.providerHandleChain.at(-1)?.handle.nativeId).not.toBe(
    THREAD
  )
})

it('refuses /clear while the agent is replying, and leaves queued messages waiting', async () => {
  const { current, first } = await codexChat()
  current
    .providerEvents()
    .appendItem(
      { provider: 'codex', threadId: THREAD, turnId: 'running', ordinal: 0 },
      { kind: 'turn', turnId: 'running', state: 'running' },
      { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
  await current.host.flushStreamedEvents(SESSION)
  await current.settleAccepted(first, 'first')
  const waiting = current.send('Do this next', 'queue-if-active')
  expect(await waiting.result).toMatchObject({ ok: true, value: { queued: { state: 'waiting' } } })

  expect(await phoneSends(current, '/clear', 'claude')).toMatchObject({
    ok: false,
    refusal: { details: { reason: 'turnActive' } }
  })
  expect(current.store.getRecord(SESSION)?.conversationCommand).toBeUndefined()
  expect(await current.drafts()).toMatchObject([{ messageId: waiting.id, state: 'waiting' }])
  expect(current.dispatch.mock.calls).toHaveLength(1)
})

it('does not let a teammate clear through a send', async () => {
  const { current, first } = await codexChat()
  await current.settleAccepted(first, 'first')
  await phoneSends(current, '/clear', undefined, {
    ...phone,
    callerScope: { kind: 'bot-share', botId: 'bot-1', accountId: 'account-1', member: true }
  })
  expect(current.store.getRecord(SESSION)?.conversationCommand).toBeUndefined()
})
