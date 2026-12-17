import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { AndroidDelivery } from './android-delivery'

it('replays only unconfirmed deliveries in their original pairing after restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-'))
  try {
    const file = join(dir, 'outbox')
    let scope = 'account-a'
    const reopen = () => new AndroidDelivery(file, new Uint8Array(32), () => scope)
    const queue = reopen()
    const alert = {
      notificationEpoch: 'boot',
      notificationSeq: 4,
      notificationId: 'item',
      source: 'plugin' as const,
      title: 'sensitive content',
      body: '',
      agentState: null
    }
    const receipt = queue.enqueue('a', alert)!
    queue.enqueue('b', alert)
    queue.ack('b', receipt, 'presented')
    queue.enqueue('b', { ...alert, kind: 'dismiss' })
    await queue.flush()
    expect(readFileSync(file, 'utf8')).not.toContain('sensitive content')
    const next = reopen()
    await next.flush()
    const seen: string[] = []
    next.subscribe('a', (frame) => seen.push(frame.receipt))
    next.subscribe('b', (frame) => seen.push(frame.notification.kind ?? 'alert'))
    expect(seen).toEqual([receipt, 'dismiss'])
    next.ack('a', receipt, 'received')
    next.ack('a', receipt, 'presented')
    expect(next.status('a', receipt)).toBe('presented')
    await next.flush()
    const restarted = reopen()
    await restarted.flush()
    restarted.subscribe('a', () => seen.push('duplicate'))
    scope = 'account-b'
    const changed = reopen()
    await changed.flush()
    await changed.flush()
    changed.subscribe('b', () => seen.push('leak'))
    expect(seen).toEqual([receipt, 'dismiss'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
