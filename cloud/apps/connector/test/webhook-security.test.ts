import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { verifyStandardWebhook } from '../src/webhook-security.js'

describe('standard webhook verification', () => {
  it('verifies raw body and rejects alteration, replay and oversize input', () => {
    const body = Buffer.from('{"ok":true}'), timestamp = String(Math.floor(Date.now() / 1000))
    const signature = createHmac('sha256', 'secret').update(`${timestamp}.`).update(body).digest('hex')
    const headers = { 'x-webhook-timestamp': timestamp, 'x-webhook-signature': `sha256=${signature}`, 'x-webhook-delivery': 'd1' }
    expect(verifyStandardWebhook(body, headers, 'secret')).toEqual({ ok: true, deliveryId: 'd1' })
    expect(verifyStandardWebhook(Buffer.from('{}'), headers, 'secret')).toMatchObject({ ok: false })
    expect(verifyStandardWebhook(body, { ...headers, 'x-webhook-timestamp': '1' }, 'secret')).toMatchObject({ reason: 'timestamp_out_of_window' })
    expect(verifyStandardWebhook(Buffer.alloc(1024 * 1024 + 1), headers, 'secret')).toMatchObject({ reason: 'body_too_large' })
  })
})
