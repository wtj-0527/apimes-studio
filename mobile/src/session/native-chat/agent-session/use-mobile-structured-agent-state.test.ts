import { createElement, useLayoutEffect } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../../../src/shared/agent-session/journal/agent-session-journal-types'
import { recordRuntimeStatusProbe } from '../../../transport/connection/runtime-status-probe'
import type { RpcClient } from '../../../transport/rpc/rpc-client-contract'
import { useMobileStructuredAgentState } from './use-mobile-structured-agent-state'

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'web' }
}))

vi.mock('../transcript/viewport/use-mobile-native-chat-place-keeper', () => ({
  mobileNativeChatReaderIsAway: () => readerIsAway
}))

const EPOCH = 'epoch-1'
let readerIsAway = true
type Page = { cursor: { sequence: number }; fromSequence?: number; limit: number }

const row = (sequence: number): AgentJournalRenderItem => ({
  itemId: `row-${sequence}`,
  revision: 1,
  sequence,
  sequenceIndex: 0,
  observedAt: sequence,
  body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: `row ${sequence}` }] }
})
const tool = (sequence: number, state: 'running' | 'completed'): AgentJournalRenderItem => ({
  ...row(sequence),
  revision: state === 'running' ? 1 : 2,
  body: { kind: 'tool-call', name: 'Bash', state, input: '{}' }
})
const range = (from: number, to: number) =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, at) => row(from + at))
const sequencesOf = (items: readonly AgentJournalRenderItem[]) => items.map((item) => item.sequence)
const upTo = (from: number, to: number) => sequencesOf(range(from, to))

/** A host with one row per sequence. Past 200 sequences behind, a reopened stream gets the newest 75 rows. */
function phoneAndHost(newest: number) {
  let last = newest
  const pages: Page[] = []
  const revised = new Map<number, AgentJournalRenderItem>()
  const hostRange = (from: number, to: number) =>
    range(from, to).map((item) => revised.get(item.sequence) ?? item)
  let answer = (page: Page): Promise<unknown> => Promise.resolve(read(page))
  let push: (event: unknown) => void = () => {}
  const page = (items: AgentJournalRenderItem[], direction: string) => ({
    sessionId: 's',
    epoch: EPOCH,
    direction,
    items,
    removedItemIds: [],
    submissions: [],
    window: {
      oldest: null,
      newest: null,
      nextCursor: { epoch: EPOCH, sequence: items[0]?.sequence ?? 0 }
    },
    liveCursor: { epoch: EPOCH, sequence: last },
    hasOlder: (items[0]?.sequence ?? 1) > 1,
    hasNewer: false
  })
  const read = ({ cursor, fromSequence = 1, limit }: Page) => ({
    ok: true,
    page: page(
      hostRange(Math.max(fromSequence, cursor.sequence - limit), cursor.sequence - 1),
      'before'
    )
  })
  const calls = {
    getState: () => 'connected',
    onStateChange: () => () => {},
    sendRequest: async (method: string, params: Page) => {
      if (method !== 'agentSession.history') {
        return { id: '1', ok: true, result: {} }
      }
      pages.push(params)
      return { id: '1', ok: true, result: await answer(params) }
    },
    subscribe: (_method: string, params: { cursor?: { sequence: number } }, listener: never) => {
      push = listener
      const held = params.cursor?.sequence
      queueMicrotask(() =>
        push(
          held === undefined || last - held > 200
            ? {
                type: 'snapshot',
                sessionId: 's',
                fence: 1,
                page: page(hostRange(Math.max(1, last - 74), last), 'tail')
              }
            : batch(hostRange(held + 1, last))
        )
      )
      return () => {}
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the hook under test calls only these members.
  const client = calls as unknown as RpcClient
  const batch = (items: AgentJournalRenderItem[]) => ({
    type: 'batch',
    sessionId: 's',
    fence: 1,
    batch: { cursor: { epoch: EPOCH, sequence: last }, items, removedItemIds: [], submissions: [] }
  })
  recordRuntimeStatusProbe(client, {
    protocolVersion: 1,
    capabilities: ['agent-session.subscribe-installs-host.v1']
  })
  return {
    client,
    pages,
    read,
    revise: (item: AgentJournalRenderItem) => void revised.set(item.sequence, item),
    grow: (by: number) => void (last += by),
    answerWith: (next: typeof answer) => void (answer = next)
  }
}

let mounted: ReactTestRenderer | null = null
let chats = 0
beforeEach(() => {
  readerIsAway = true
  vi.useFakeTimers()
})
afterEach(() => {
  act(() => mounted?.unmount())
  mounted = null
  vi.useRealTimers()
})
const settle = (ms = 200) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

/** The list: near its top, every layout asks for the next page. */
function NearTop({ rows, ask }: { rows: number; ask: () => void }) {
  useLayoutEffect(() => {
    if (rows > 0) {
      ask()
    }
  })
  return null
}

async function openChat(client: RpcClient, nearTop: () => boolean = () => false) {
  let latest!: ReturnType<typeof useMobileStructuredAgentState>
  const sessionKey = `chat-${++chats}`
  function Harness({ connected }: { connected: boolean }) {
    latest = useMobileStructuredAgentState({
      client,
      sessionId: 's',
      sessionKey,
      composerScopeKey: sessionKey,
      enabled: true,
      connected
    })
    const { state, earlier } = latest
    return nearTop()
      ? createElement(NearTop, { rows: state.items.length, ask: earlier.loadEarlier })
      : null
  }
  const draw = async (connected: boolean) => {
    await act(async () => {
      if (mounted) {
        mounted.update(createElement(Harness, { connected }))
      } else {
        mounted = create(createElement(Harness, { connected }))
      }
    })
    await settle()
  }
  await draw(true)
  return {
    read: () => latest,
    rows: () => sequencesOf(latest.state.items),
    scrollUp: async () => {
      act(() => latest.earlier.loadEarlier())
      await settle()
    },
    drop: () => draw(false),
    reconnect: () => draw(true)
  }
}

describe('older pages on a line that keeps dropping', () => {
  it('keeps the rows a reader paged in when a reopened stream only sends the newest ones', async () => {
    const host = phoneAndHost(1000)
    const chat = await openChat(host.client)
    await chat.scrollUp()
    await chat.scrollUp()
    expect(chat.rows()).toEqual(upTo(846, 1000))
    for (const newest of [1201, 1402, 1603]) {
      await chat.drop()
      host.grow(201)
      await chat.reconnect()
      expect(chat.rows()).toEqual(upTo(846, newest))
    }
    await chat.scrollUp()
    expect(chat.rows()).toEqual(upTo(806, 1603))
    const cursors = host.pages.map((page) => page.cursor.sequence)
    expect(new Set(cursors).size).toBe(cursors.length)
    expect(chat.read().state.historyGaps).toBeUndefined()
  })

  it('marks a stretch it could not read, and reads only that stretch on a retry', async () => {
    const host = phoneAndHost(1000)
    const chat = await openChat(host.client)
    await chat.scrollUp()
    await chat.drop()
    host.grow(201)
    host.answerWith(() => Promise.reject(new Error('timeout')))
    await chat.reconnect()
    expect(chat.read().earlier.olderPages).toBe('failed')
    expect(chat.read().state.historyGaps).toEqual([{ after: 1000, before: 1127, missing: true }])
    expect(chat.rows()).toEqual([...upTo(886, 1000), ...upTo(1127, 1201)])
    const asked = host.pages.length
    await settle(60_000)
    expect(host.pages.length).toBe(asked)
    host.answerWith((page) => Promise.resolve(host.read(page)))
    await chat.scrollUp()
    expect(chat.rows()).toEqual(upTo(876, 1201))
  })

  it('reads again a held tool call that finished while the phone was away', async () => {
    const host = phoneAndHost(1000)
    host.revise(tool(990, 'running'))
    const chat = await openChat(host.client)
    await chat.scrollUp()
    await chat.drop()
    host.revise(tool(990, 'completed'))
    host.grow(201)
    await chat.reconnect()
    expect(chat.read().state.items.find((item) => item.sequence === 990)?.body).toMatchObject({
      state: 'completed'
    })
    expect(chat.rows()).toEqual(upTo(886, 1201))
  })

  it('takes the newest rows alone for a reader at the tail', async () => {
    readerIsAway = false
    const host = phoneAndHost(1000)
    const chat = await openChat(host.client)
    await chat.drop()
    host.grow(201)
    await chat.reconnect()
    expect(chat.rows()).toEqual(upTo(1127, 1201))
    expect(host.pages).toEqual([])
  })

  it('resumes a page the line cut off once, then waits for a tap', async () => {
    const host = phoneAndHost(1000)
    const chat = await openChat(host.client)
    host.answerWith(() => new Promise(() => {}))
    for (let drops = 0; drops < 5; drops += 1) {
      // What the list does while its reader is near the top.
      if (chat.read().earlier.olderPages === 'idle') {
        await chat.scrollUp()
      }
      await chat.drop()
      await chat.reconnect()
    }
    expect(chat.read().earlier.olderPages).toBe('failed')
    expect(host.pages.map(({ cursor, limit }) => [cursor.sequence, limit])).toEqual([
      [926, 40],
      [926, 10]
    ])
    host.answerWith((page) => Promise.resolve(host.read(page)))
    await chat.scrollUp()
    expect(chat.rows()).toEqual(upTo(916, 1000))
  })

  it('draws a page once when its first answer arrives after the retry', async () => {
    const host = phoneAndHost(1000)
    const chat = await openChat(host.client)
    const answers: (() => void)[] = []
    host.answerWith(
      (page) => new Promise((resolve) => answers.push(() => resolve(host.read(page))))
    )
    await chat.scrollUp()
    await chat.drop()
    await chat.reconnect()
    await chat.scrollUp()
    for (const answer of answers) {
      answer()
      await settle()
    }
    expect(host.pages.length).toBe(2)
    expect(chat.rows()).toEqual(upTo(916, 1000))
  })
  it('reads each page once, and no large one, while the reader stays near the top', async () => {
    const host = phoneAndHost(1000)
    let nearTop = false
    const chat = await openChat(host.client, () => nearTop && host.pages.length < 4)
    nearTop = true
    await chat.scrollUp()
    expect(host.pages.map(({ cursor, limit }) => [cursor.sequence, limit])).toEqual([
      [926, 40],
      [886, 40],
      [846, 40],
      [806, 40]
    ])
    expect(chat.rows()).toEqual(upTo(766, 1000))
  })
})
