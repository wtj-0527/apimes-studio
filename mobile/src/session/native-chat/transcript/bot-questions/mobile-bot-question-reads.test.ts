import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import type { BotItemShowRead } from '../../../../../../src/shared/bots/items/bot-item-schema'
import type { BotItem, BotItemEvent } from '../../../../../../src/shared/bots/items/bot-items'
import { hostBotsKey } from '../../../../bots/core/host-bots-read'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import type { RpcResponse } from '../../../../transport/rpc/rpc-wire-types'
import { HOST_REFRESH_FALLBACK_MS } from '../../../../worktree/execution-hosts/host-worktree-refresh'
import { sendMobileBotQuestionAnswer } from './mobile-bot-question-send'
import {
  rereadMobileBotQuestion,
  useMobileBotQuestion,
  type MobileBotQuestionLive
} from './mobile-bot-question-reads'

const { appStateListeners, mockAppState } = vi.hoisted(() => {
  const listeners = new Set<(state: string) => void>()
  return {
    appStateListeners: listeners,
    mockAppState: {
      currentState: 'active',
      addEventListener: (_event: string, listener: (state: string) => void) => {
        listeners.add(listener)
        return {
          remove() {
            listeners.delete(listener)
          }
        }
      }
    }
  }
})

vi.mock('react-native', () => ({
  AppState: mockAppState
}))

vi.mock('../../../../platform/haptics/haptics', () => ({
  triggerError() {},
  triggerSelection() {},
  triggerSuccess() {}
}))

const event = (id: string, kind: 'bot' | 'owner', data: Record<string, unknown>): BotItemEvent => ({
  id,
  kind: 'commented',
  actor: kind === 'bot' ? { kind, botId: 'b1', chatId: 'c1' } : { kind },
  data,
  at: 1
})

const askEvent = (id: string, prompt: string): BotItemEvent =>
  event(id, 'bot', {
    text: prompt,
    ask: { questions: [{ prompt, options: [{ label: 'Yes' }, { label: 'No' }] }] }
  })

const makeItem = (uid: string, over: Partial<BotItem> = {}): BotItem => ({
  uid,
  number: 1,
  owner: { botId: 'b1', name: null },
  title: 'Ship it',
  description: null,
  doneMeans: null,
  status: 'needs_you',
  chat: { id: 'c1', kind: 'home', title: null },
  madeBy: null,
  question: null,
  closeNote: null,
  wait: null,
  links: [],
  version: 1,
  lastEventId: 'e1',
  othersLastEventId: 'e1',
  snoozedUntil: null,
  lastActivityAt: 1,
  createdAt: 1,
  updatedAt: 1,
  closedAt: null,
  ...over
})

const openShow = (uid: string): RpcResponse => ({
  id: 'r',
  ok: true,
  result: {
    item: makeItem(uid, { waitingAsk: 'e1', lastEventId: 'e1' }),
    events: [askEvent('e1', 'Ship today?')]
  } satisfies BotItemShowRead
})

const answeredShow = (uid: string): RpcResponse => ({
  id: 'r',
  ok: true,
  result: {
    item: makeItem(uid, { status: 'working', lastEventId: 'e2', version: 2 }),
    events: [
      askEvent('e1', 'Ship today?'),
      event('e2', 'owner', { text: 'Yes', answers: 'e1', requestId: 'req-1' })
    ]
  } satisfies BotItemShowRead
})

const failedShow = (): RpcResponse => ({
  id: 'r',
  ok: false,
  error: { code: 'internal', message: 'transient' }
})

function makeFakeClient(handler: (method: string, params: unknown) => Promise<RpcResponse>) {
  let listener: ((payload: unknown) => void) | null = null
  const sendRequest = (method: string, params?: unknown) => handler(method, params)
  const subscribe = (_method: string, _params: unknown, onData: (payload: unknown) => void) => {
    listener = onData
    return () => {
      if (listener === onData) {
        listener = null
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub implementing only the methods used by reads and event subscription
  const client = {
    sendRequest,
    subscribe,
    getState: () => 'connected',
    getLastConnectedAt: () => 1,
    onStateChange: () => () => {}
  } as unknown as RpcClient
  return {
    client,
    emit: (payload: unknown) => listener?.(payload)
  }
}

let renderer: ReactTestRenderer | undefined

afterEach(() => {
  act(() => renderer?.unmount())
  renderer = undefined
  mockAppState.currentState = 'active'
  appStateListeners.clear()
  vi.useRealTimers()
})

function mountQuestion(args: {
  client: RpcClient
  hostKey: string
  botId: string
  uid: string
  questionId: string
}) {
  let latest: MobileBotQuestionLive | null = null
  function Probe(): null {
    latest = useMobileBotQuestion(args)
    return null
  }
  act(() => {
    renderer = create(createElement(Probe))
  })
  return {
    latest: () => latest!,
    unmount: () => {
      act(() => renderer?.unmount())
      renderer = undefined
    }
  }
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

it('still retries on fallback tick when an older read lands after a newer refresh failed', async () => {
  vi.useFakeTimers()
  const uid = 'item-older-lands-after-newer-fail'
  const hostKey = hostBotsKey('mac-1')
  let resolveFirst!: (res: RpcResponse) => void
  let phase: 'first' | 'fail' | 'answered' = 'first'
  const stub = makeFakeClient(() => {
    if (phase === 'first') {
      phase = 'fail'
      return new Promise<RpcResponse>((resolve) => {
        resolveFirst = resolve
      })
    }
    if (phase === 'fail') {
      phase = 'answered'
      return Promise.resolve(failedShow())
    }
    return Promise.resolve(answeredShow(uid))
  })

  const probe = mountQuestion({
    client: stub.client,
    hostKey,
    botId: 'b1',
    uid,
    questionId: 'e1'
  })
  act(() => stub.emit({ type: 'ready' }))
  await flushMicrotasks()

  // A newer concurrent read (e.g. from answering) fails while the initial read is still in flight.
  await rereadMobileBotQuestion(stub.client, hostKey, uid, ['e1'])

  // Older slow read lands with stale open state.
  resolveFirst(openShow(uid))
  await flushMicrotasks()
  expect(probe.latest().kind).toBe('open')

  // Because the newer ticket failed, fallback tick must still retry and settle.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(HOST_REFRESH_FALLBACK_MS)
  })
  await flushMicrotasks()

  expect(probe.latest().kind).toBe('answered')
})

it('does not drop a botsChanged notice that arrives while a read is in flight', async () => {
  vi.useFakeTimers()
  const uid = 'item-inflight-notice'
  const hostKey = hostBotsKey('mac-1')
  let resolveFirst!: (res: RpcResponse) => void
  let first = true
  const stub = makeFakeClient(() => {
    if (first) {
      first = false
      return new Promise<RpcResponse>((resolve) => {
        resolveFirst = resolve
      })
    }
    return Promise.resolve(answeredShow(uid))
  })

  const probe = mountQuestion({
    client: stub.client,
    hostKey,
    botId: 'b1',
    uid,
    questionId: 'e1'
  })
  act(() => stub.emit({ type: 'ready' }))
  await flushMicrotasks()

  // Notice arrives before the in-flight read settles.
  act(() =>
    stub.emit({
      type: 'botsChanged',
      botId: 'b1',
      kinds: ['items'],
      itemUids: { b1: [uid] }
    })
  )

  // Resolving the stale first read immediately triggers the coalesced follow-up without waiting for the timer.
  resolveFirst(openShow(uid))
  await flushMicrotasks()
  await flushMicrotasks()

  expect(probe.latest()).toMatchObject({
    kind: 'answered',
    answers: [{ key: 'e2', requestId: 'req-1', text: 'Yes', images: [] }]
  })
})

it('settles on a stored answer while the read after it is lost and an older one lands late', async () => {
  const uid = 'item-answered-reread-lost'
  const hostKey = hostBotsKey('mac-1')
  let answered = false
  let shows = 0
  let resolveOlder!: (res: RpcResponse) => void
  const stub = makeFakeClient((method) => {
    if (method === 'bots.items.owner.comment') {
      answered = true
      return Promise.resolve({ id: 'r', ok: true, result: { eventId: 'e2' } })
    }
    shows += 1
    if (shows === 1) {
      return new Promise<RpcResponse>((resolve) => {
        resolveOlder = resolve
      })
    }
    return answered ? new Promise<RpcResponse>(() => {}) : Promise.resolve(openShow(uid))
  })
  const probe = mountQuestion({ client: stub.client, hostKey, botId: 'b1', uid, questionId: 'e1' })

  let failed: string | null | undefined
  await act(async () => {
    void sendMobileBotQuestionAnswer({
      client: stub.client,
      target: { hostKey, uid, questionId: 'e1' },
      place: 'asking-chat',
      text: 'Yes',
      once: 'option-0',
      requestIds: true,
      hostName: 'Example host',
      t: (_key, fallback) => fallback
    }).then((result) => {
      failed = result
    })
  })
  await flushMicrotasks()
  await flushMicrotasks()
  expect(failed).toBeNull()
  resolveOlder(openShow(uid))
  await flushMicrotasks()

  expect(probe.latest()).toMatchObject({
    kind: 'answered',
    answers: [{ key: 'e2', requestId: 'chat-question:e1:option-0', text: 'Yes' }]
  })
})

it('reads again when the event stream comes up after a poll, as an answer in between sent no event', async () => {
  vi.useFakeTimers()
  const uid = 'item-answered-before-ready'
  let answered = false
  const stub = makeFakeClient(() => Promise.resolve(answered ? answeredShow(uid) : openShow(uid)))
  const probe = mountQuestion({
    client: stub.client,
    hostKey: hostBotsKey('mac-1'),
    botId: 'b1',
    uid,
    questionId: 'e1'
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(HOST_REFRESH_FALLBACK_MS)
  })
  expect(probe.latest().kind).toBe('open')

  answered = true
  act(() => stub.emit({ type: 'ready' }))
  await flushMicrotasks()

  expect(probe.latest().kind).toBe('answered')
})
