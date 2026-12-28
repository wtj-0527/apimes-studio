import { afterEach, expect, it, vi } from 'vitest'
import { DesktopDelivery } from '#shared/apimes/link-path/desktop-delivery'
import { desktopReplies } from '#shared/apimes/link-path/desktop-reply'

const open: DesktopDelivery[] = []
afterEach(() => {
  for (const delivery of open.splice(0)) {
    delivery.close()
  }
})
function host() {
  const delivery = new DesktopDelivery(
    'host',
    () => {},
    () => {}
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
  const sessions = Array.from({ length: 6 }, host)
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
