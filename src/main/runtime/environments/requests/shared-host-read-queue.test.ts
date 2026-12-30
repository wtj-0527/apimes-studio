import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RuntimeRpcResponse } from '#shared/remote-runtime/rpc/runtime-rpc-envelope'
import { NO_SHARED_HOSTS, setSharedHosts } from '#shared/remote-runtime/pairing/shared-host-keys'
import { setP2pDiagnosticsPortLoader } from '../../../apimes/p2p/p2p-diagnostics-port'
import { sharedHostDirect } from '../../../bots/shared-with-me/shared-host-routes'
import { enqueueRuntimeCall } from './runtime-environment-call-queue'
import { enqueueSharedHostList, joinQueuedSharedHostRead } from './shared-host-read-queue'

const HOST = 'shared-host'
type Answer = RuntimeRpcResponse<unknown>
const answer: Answer = { id: 'x', ok: true, result: null, _meta: { runtimeId: 'r' } }

beforeEach(() => {
  vi.useFakeTimers()
  setP2pDiagnosticsPortLoader(async () => {
    throw new Error('no route')
  })
  setSharedHosts({
    ...NO_SHARED_HOSTS,
    host: (id) =>
      id === HOST
        ? {
            name: 'bot',
            offer: {
              relay: {
                v: 1,
                directorUrl: 'https://relay.test',
                cellUrl: 'wss://relay.test',
                assignmentEpoch: 1,
                relayHostId: 'AAAAAAAAAAAAAAAAAAAAAA',
                inviteToken: 'x',
                e2eeFraming: 2,
                inviteExpiresAt: 1
              },
              hostPublicKeyB64: 'x',
              deviceId: 'd'
            },
            credential: {
              kind: 'device-key',
              deviceId: 'd',
              sign: async () => new Uint8Array()
            },
            relay: { entry: () => undefined, save: () => {} }
          }
        : null
  })
})
afterEach(() => {
  setSharedHosts(null)
  vi.useRealTimers()
})

it('sends a message first, then long lists one at a time once the first route is known', async () => {
  const direct = sharedHostDirect(HOST)!
  direct.onDialed!()
  const sent: string[] = []
  const done: (() => void)[] = []
  const send = (method: string) => () =>
    new Promise<Answer>((resolve) => {
      sent.push(method)
      done.push(() => resolve(answer))
    })
  for (const method of ['session.tabs.listAll', 'worktree.lineageList']) {
    expect(enqueueSharedHostList(HOST, method, send(method))).not.toBeNull()
  }
  void enqueueRuntimeCall(HOST, 'agentSession.send', send('agentSession.send'))
  await vi.advanceTimersByTimeAsync(1_000)
  expect(sent).toEqual(['agentSession.send'])
  direct.onRoute!('peer')
  await vi.advanceTimersByTimeAsync(0)
  expect(sent).toEqual(['agentSession.send', 'session.tabs.listAll'])
  done[1]!()
  await vi.advanceTimersByTimeAsync(0)
  expect(sent.at(-1)).toBe('worktree.lineageList')

  // Without a direct route they still come, on the relay.
  done[2]!()
  direct.onDialed!()
  void enqueueSharedHostList(HOST, 'bots.activity', send('bots.activity'))
  await vi.advanceTimersByTimeAsync(8_000)
  expect(sent.at(-1)).toBe('bots.activity')
  done.at(-1)!()
})

it('keeps long lists off the relay while a try waits for it, never what the user does, and not for long', async () => {
  const direct = sharedHostDirect(HOST)!
  const sent: string[] = []
  const send = (method: string) => async () => {
    sent.push(method)
    return answer
  }
  const list = (method: string) => void enqueueSharedHostList(HOST, method, send(method))
  direct.onRelayWait!()
  list('bots.activity')
  const acts = [
    'agentSession.send',
    'agentSession.cancel',
    'agentSession.create',
    'bots.chats.open'
  ]
  for (const method of acts) {
    expect(enqueueSharedHostList(HOST, method, send(method))).toBeNull()
    void enqueueRuntimeCall(HOST, method, send(method))
  }
  await vi.advanceTimersByTimeAsync(20_000)
  expect(sent).toEqual(acts)
  direct.onTried!({ stage: 'relay_wait', error: new Error('relay_busy'), durationMs: 1 })
  await vi.advanceTimersByTimeAsync(0)
  expect(sent.at(-1)).toBe('bots.activity')

  // One that never says it ended.
  direct.onRelayWait!()
  list('worktree.lineageList')
  await vi.advanceTimersByTimeAsync(24_000)
  expect(sent.at(-1)).toBe('bots.activity')
  await vi.advanceTimersByTimeAsync(1_000)
  expect(sent.at(-1)).toBe('worktree.lineageList')
})

it('joins a read still waiting its turn, and never one already sent', async () => {
  const runs: (() => Promise<Answer>)[] = []
  let sent = 0
  const read = () =>
    joinQueuedSharedHostRead(
      HOST,
      'bots.chatTree',
      [{ botId: 'b' }],
      async () => {
        sent++
        return answer
      },
      (run) =>
        new Promise((resolve) => {
          runs.push(() => {
            const pending = run()
            resolve(pending)
            return pending
          })
        })
    )
  const both = [read(), read()]
  expect(runs).toHaveLength(1)
  void runs[0]!()
  void read()
  expect(runs).toHaveLength(2)
  expect(await Promise.all(both)).toEqual([answer, answer])
  expect(sent).toBe(1)
})
