import { afterEach, expect, it, vi } from 'vitest'
import { sharedAgentPool } from '#shared/apimes/link-path/desktop-budget'
import { DesktopDelivery } from '#shared/apimes/link-path/desktop-delivery'
import { desktopReplies } from '#shared/apimes/link-path/desktop-reply'

const open: DesktopDelivery[] = []
afterEach(() => {
  for (const delivery of open.splice(0)) {
    delivery.close()
  }
})
function host(teammate?: string, side: 'host' | 'device' = 'host') {
  const delivery = new DesktopDelivery(
    'host',
    () => {},
    () => {},
    { pool: teammate ? sharedAgentPool(side, teammate) : undefined }
  )
  open.push(delivery)
  return delivery
}
const call = JSON.stringify({ id: 'call', method: 'read' })
const answer = JSON.stringify({ id: 'call', ok: true, result: 1 })

it('bounds a peer that never acknowledges, however small its messages are', () => {
  const delivery = host()
  while (delivery.send('{}')) {}
  expect(delivery.bytes).toBeLessThanOrEqual(8 * 1024 * 1024)
  const overflow = vi.fn()
  let replies = 0
  while (!overflow.mock.calls.length && replies < 1e5) {
    desktopReplies(delivery, call, overflow).text(answer)
    replies++
  }
  expect(replies).toBeGreaterThan(512)
  expect(overflow).toHaveBeenCalledOnce()
  expect(delivery.bytes).toBeLessThanOrEqual(9 * 1024 * 1024)
})

it('keeps room for replies when other sessions have filled the process', () => {
  const sessions = Array.from({ length: 6 }, () => host())
  for (const delivery of sessions) {
    while (delivery.send('x'.repeat(4096))) {}
  }
  const overflow = vi.fn()
  for (const delivery of sessions) {
    for (let i = 0; i < 256; i++) {
      desktopReplies(delivery, call, overflow).text(answer)
    }
  }
  expect(overflow).not.toHaveBeenCalled()
  expect(sessions.reduce((sum, delivery) => sum + delivery.bytes, 0)).toBeLessThan(24 * 1024 * 1024)
})

const MB = 1024 * 1024
const fill = (delivery: DesktopDelivery) => {
  while (delivery.send('x'.repeat(4096))) {}
}
/** Takes the first piece of a message of `size` bytes, and never the rest. */
const start = (delivery: DesktopDelivery, size: number) => {
  delivery.attach(
    0,
    () => {},
    () => false
  )
  const data = Buffer.alloc(8192).toString('base64')
  delivery.receive({ seq: 1, kind: 'binary', size, offset: 0, data })
}

it('leaves the owner’s own computers their room, whatever teammates leave waiting', () => {
  const teammates = ['ann', 'bob', 'cat', 'dan', 'eve', 'fay']
  for (const name of teammates) {
    fill(host(name))
    try {
      start(host(name), 8 * MB)
    } catch {}
  }
  const own = host()
  expect(own.send('x'.repeat(4 * MB))).toBe(true)
  expect(() => start(own, 4 * MB)).not.toThrow()
})

it('bounds one teammate on however many links, and still answers the others', () => {
  const links = Array.from({ length: 4 }, () => host('ann'))
  links.forEach(fill)
  expect(links.reduce((sum, { bytes }) => sum + bytes, 0)).toBeLessThanOrEqual(8 * MB)
  start(links[0]!, 8 * MB)
  expect(() => start(links[1]!, 8 * MB)).toThrow('desktop_overflow')
  fill(host('bob'))
  expect(host('cat').send('x'.repeat(4 * MB))).toBe(true)
})

it.each([
  ['host', 'device'],
  ['device', 'host']
] as const)('leaves the %s side full without taking room from the %s side', (full, other) => {
  for (const name of ['ann', 'bob', 'cat', 'dan']) {
    fill(host(name, full))
    try {
      start(host(name, full), 8 * MB)
      start(host(name, full), 4 * MB)
    } catch {}
  }
  expect(host('eve', full).send('x'.repeat(4 * MB))).toBe(false)
  const free = host('ann', other)
  expect(free.send('x'.repeat(4 * MB))).toBe(true)
  expect(() => start(free, 8 * MB)).not.toThrow()
})

it('keeps a slow teammate connected when others have filled all that teammates share', () => {
  ;['ann', 'bob', 'cat', 'dan'].map((name) => fill(host(name)))
  const overflow = vi.fn()
  const slow = host('eve')
  for (let i = 0; i < 256; i++) {
    desktopReplies(slow, call, overflow).text(answer)
  }
  expect(overflow).not.toHaveBeenCalled()
})
