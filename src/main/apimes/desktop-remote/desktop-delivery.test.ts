import { desktopReplies } from '#shared/apimes/link-path/desktop-reply'
import { expect, it, afterEach, vi } from 'vitest'
import { DesktopDelivery, type DeliveryFrame } from '#shared/apimes/link-path/desktop-delivery'
const live = new Set<DesktopDelivery>()
afterEach(() => {
  for (const endpoint of live) {
    endpoint.close()
  }
  live.clear()
  vi.useRealTimers()
})
function link() {
  const requests: DeliveryFrame[] = []
  const replies: DeliveryFrame[] = []
  const writes: string[] = []
  const results: string[] = []
  const fail = () => {
    throw new Error('wire')
  }
  const host = new DesktopDelivery(
    'host',
    (body) => {
      writes.push(String(body))
      host.send(JSON.stringify({ id: JSON.parse(String(body)).id, ok: true }))
    },
    fail
  )
  const client = new DesktopDelivery('device', (body) => results.push(String(body)), fail)
  live.add(client)
  live.add(host)
  const resume = () => {
    client.detach()
    host.detach()
    requests.length = replies.length = 0
    host.attach(
      client.cursor,
      (f) => replies.push(f),
      () => false
    )
    client.attach(
      host.cursor,
      (f) => requests.push(f),
      () => false
    )
  }
  resume()
  return { requests, replies, writes, results, host, client, resume }
}
const operation = JSON.stringify({ id: 'one', method: 'save' })
it('resumes a completed write after both result and acceptance are lost', () => {
  const { client, host, requests, replies, writes, results, resume } = link()
  client.send(operation)
  host.receive(requests.shift()!)
  expect(writes).toEqual([operation])
  resume()
  expect(requests).toHaveLength(0)
  client.receive(replies.shift()!)
  host.receive(requests.shift()!)
  expect(results).toHaveLength(1)
  expect(host.bytes).toBeLessThan(1024)
  expect(client.bytes).toBe(0)
  expect(writes).toEqual([operation])
})
it('resends only an incomplete operation and suppresses duplicated frames', () => {
  const { client, host, requests, writes, resume } = link()
  const large = JSON.stringify({ id: 'one', method: 'write', params: 'x'.repeat(9000) })
  client.send(large)
  host.receive(requests.shift()!)
  resume()
  for (const frame of [...requests, ...requests]) {
    host.receive(frame)
  }
  expect(writes).toEqual([large])
})
it('cancels an incomplete write across a generation change', () => {
  const { client, host, requests, writes, resume } = link()
  client.send(JSON.stringify({ id: 'one', method: 'write', params: 'x'.repeat(9000) }))
  host.receive(requests.shift()!)
  client.retire('one')
  resume()
  host.receive(requests.shift()!)
  expect(writes).toEqual([])
  expect(host.cursor).toBe(1)
})
it('rejects a conflicting request id and a forged resume cursor', () => {
  const { client, host, requests, writes } = link()
  client.send(operation)
  const frame = requests.shift()!
  host.receive(frame)
  const payload = operation.replace('save', 'drop')
  expect(() =>
    host.receive({
      ...frame,
      seq: 2,
      kind: 'text',
      data: Buffer.from(payload).toString('base64'),
      size: payload.length,
      offset: 0
    })
  ).toThrow('operation_conflict')
  expect(() => client.validate(2)).toThrow('invalid_cursor')
  expect(writes).toEqual([operation])
})
it('refuses new data at capacity while retaining unconfirmed operations', () => {
  const { client, requests, resume } = link()
  client.send(operation)
  const capacity = 8 * 1024 * 1024 - 65536 - client.bytes - 512
  expect(client.send(new Uint8Array(capacity + 1))).toBe(false)
  expect(client.send(new Uint8Array(capacity))).toBe(true)
  expect(client.congested).toBe(true)
  expect(client.send(new Uint8Array(1))).toBe(false)
  resume()
  expect(requests[0]).toMatchObject({ seq: 1, data: Buffer.from(operation).toString('base64') })
})
it('finishes messages in both directions while both queues are full', () => {
  vi.useFakeTimers()
  const { client, host, requests, replies, writes, results } = link()
  const body = (name: string) => JSON.stringify(name + 'x'.repeat(3.9e6))
  for (const name of ['a', 'b']) {
    expect(client.send(body(name))).toBe(true)
    expect(host.send(body(name))).toBe(true)
  }
  expect(host.send(body('c'))).toBe(false)
  for (let i = 0; i < 20000 && (writes.length < 2 || results.length < 4); i++) {
    vi.advanceTimersByTime(1)
    for (const [frames, end] of [
      [requests, host],
      [replies, client]
    ] as const) {
      while (frames.length) {
        end.receive(frames.shift()!)
      }
    }
  }
  expect(results.filter((text) => text.length > 100).map((text) => text[1])).toEqual(['a', 'b'])
  expect(writes.map((text) => text[1])).toEqual(['a', 'b'])
})
it('does not execute the first operation again after the digest window rolls over', () => {
  const { client, host, requests, replies, writes } = link()
  const first = JSON.stringify({ id: 'operation-1', method: 'write' })
  let oldFrame
  for (let i = 1; i <= 50000; i++) {
    const body = i === 1 ? first : JSON.stringify({ id: `operation-${i}`, method: 'write' })
    expect(client.send(body)).toBe(true)
    while (requests.length) {
      const frame = requests.shift()!
      if (i === 1) {
        oldFrame = frame
      }
      host.receive(frame)
    }
    while (replies.length) {
      client.receive(replies.shift()!)
    }
    while (requests.length) {
      host.receive(requests.shift()!)
    }
  }
  host.receive(oldFrame!)
  expect(writes.filter((body) => body === first)).toHaveLength(1)
})
it('replays a bounded unknown result after a large reply hits the queue limit', () => {
  const { host, client, replies, requests, results, resume } = link()
  const meta = { runtimeId: 'fixture' }
  const overflow = vi.fn()
  desktopReplies(host, JSON.stringify({ id: 'write', method: 'write' }), overflow).text(
    JSON.stringify({ id: 'write', ok: true, result: 'x'.repeat(8 * 1024 * 1024), _meta: meta })
  )
  expect(overflow).not.toHaveBeenCalled()
  resume()
  client.receive(replies.shift()!)
  host.receive(requests.shift()!)
  expect(JSON.parse(results[0]!)).toMatchObject({
    id: 'write',
    ok: false,
    error: { code: 'delivery_unknown' },
    _meta: meta
  })
  expect(host.bytes).toBe(0)
  expect(host.send(JSON.stringify({ id: 'read', ok: true }))).toBe(true)
})
