import { createHmac, timingSafeEqual } from 'node:crypto'

export const WEBHOOK_MAX_BODY_BYTES = 1024 * 1024
export const WEBHOOK_SIGNATURE_HEADER = 'x-webhook-signature'
export const WEBHOOK_TIMESTAMP_HEADER = 'x-webhook-timestamp'
export const WEBHOOK_DELIVERY_HEADER = 'x-webhook-delivery'

export type WebhookVerification = { ok: true; deliveryId: string } | { ok: false; reason: string }

export function verifyStandardWebhook(body: Buffer, headers: Record<string, string | undefined>, secret: string, now = Date.now(), windowMs = 300_000): WebhookVerification {
  if (body.byteLength > WEBHOOK_MAX_BODY_BYTES) return { ok: false, reason: 'body_too_large' }
  const timestamp = headers[WEBHOOK_TIMESTAMP_HEADER], signature = headers[WEBHOOK_SIGNATURE_HEADER], deliveryId = headers[WEBHOOK_DELIVERY_HEADER]
  if (!timestamp || !signature || !deliveryId) return { ok: false, reason: 'missing_signature' }
  const at = Number(timestamp), milliseconds = at < 1e12 ? at * 1000 : at
  if (!Number.isFinite(milliseconds) || Math.abs(now - milliseconds) > windowMs) return { ok: false, reason: 'timestamp_out_of_window' }
  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex')
  const provided = signature.replace(/^sha256=/, '').toLowerCase(), a = Buffer.from(expected, 'hex'), b = Buffer.from(provided, 'hex')
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: 'invalid_signature' }
  return { ok: true, deliveryId }
}
