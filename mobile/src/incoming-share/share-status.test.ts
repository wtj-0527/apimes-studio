import { expect, it, vi } from 'vitest'
import { watchShareSupport, shareSupport } from './share-status'
import type { RpcResponse } from '../transport/rpc/rpc-wire-types'
import { CHAT_RESUME_CAPABILITY } from '../../../src/shared/agent-session/agent-session-attachments'
import type { HostStatusClient } from '../query/host-status-query'

it('requires explicit old capabilities on every pairing and ignores late pre-restart replies', async () => {
  const hosts = [
    { id: 'mini', name: 'Mini' },
    { id: 'old', name: 'Laptop' }
  ]
  let epoch = 1
  const pending = Promise.withResolvers<RpcResponse>()
  const reply = (capabilities?: string[]): RpcResponse => ({
    id: '1',
    ok: true,
    result: { capabilities }
  })
  const client: HostStatusClient = {
    getState: () => 'connected',
    getGeneration: () => epoch,
    getLastConnectedAt: () => epoch,
    sendRequest: vi.fn(async () =>
      epoch === 1 ? pending.promise : reply([CHAT_RESUME_CAPABILITY])
    )
  }
  const old = {
    hostId: 'old',
    state: 'connected',
    client: { ...client, sendRequest: vi.fn(async () => reply([])) }
  }
  const mini = { hostId: 'mini', state: 'connected', client }
  let results: ReadonlyMap<string, boolean> = new Map()
  const publish = (value: ReadonlyMap<string, boolean>) => {
    results = value
  }
  const connecting = watchShareSupport([old, { ...mini, state: 'reconnecting' }], publish)
  await vi.waitFor(() => expect(results.get('old')).toBe(false))
  expect(shareSupport(hosts, results)).toBe('pending')
  connecting()
  const stop = watchShareSupport([old, mini], publish)
  await vi.waitFor(() => expect(results.get('old')).toBe(false))
  expect(shareSupport(hosts, results)).toBe('pending')
  expect(shareSupport([hosts[1]], results)).toBe('update')
  epoch++
  const end = watchShareSupport([old, mini], publish)
  await vi.waitFor(() => expect(shareSupport(hosts, results)).toBe('ready'))
  pending.resolve(reply([]))
  await new Promise((resolve) => setTimeout(resolve, 0))
  stop()
  expect(results.size).toBe(2)
  expect(results.get('mini')).toBe(true)
  end()
})

it('drops a confirmed old result during reconnect and reads the new epoch on the same client', async () => {
  const hosts = [{ id: 'mini', name: 'Mini' }]
  let generation = 1
  const client: HostStatusClient = {
    getState: () => 'connected',
    getGeneration: () => generation,
    getLastConnectedAt: () => generation,
    sendRequest: async () => ({
      id: 'mini',
      ok: true,
      result: { capabilities: generation === 1 ? [] : [CHAT_RESUME_CAPABILITY] }
    })
  }
  const mini = { hostId: 'mini', state: 'connected', client }
  let result = 'pending'
  const publish = (results: ReadonlyMap<string, boolean>) => {
    result = shareSupport(hosts, results)
  }
  const stop = watchShareSupport([mini], publish)
  await vi.waitFor(() => expect(result).toBe('update'))
  stop()
  const disconnected = watchShareSupport([{ ...mini, state: 'disconnected' }], publish)
  expect(result).toBe('pending')
  disconnected()
  generation++
  const end = watchShareSupport([mini], publish)
  await vi.waitFor(() => expect(result).toBe('ready'))
  end()
})
