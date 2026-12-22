import {
  createHmac,
  timingSafeEqual,
  createCipheriv,
  createDecipheriv,
  randomBytes
} from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import {
  redactWebhookKeys,
  WEBHOOK_ENVELOPE_LIMITS,
  webhookBodyFits,
  type WebhookEnvelope
} from '@apimes-cloud/connector-contract'

export function seal(key: Buffer, id: string, value: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(id))
  return Buffer.concat([iv, cipher.update(value), cipher.final(), cipher.getAuthTag()])
}
export function open(key: Buffer, id: string, data: Uint8Array) {
  const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
  cipher.setAAD(Buffer.from(id))
  cipher.setAuthTag(data.subarray(-16))
  return Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString()
}
export function verifyStandardWebhook(
  body: Buffer,
  h: IncomingHttpHeaders,
  secret: string,
  now: number
) {
  const id = h['webhook-id'],
    ts = h['webhook-timestamp'],
    sig = h['webhook-signature']
  if (
    typeof id !== 'string' ||
    !/^[\w:-]{1,128}$/.test(id) ||
    typeof ts !== 'string' ||
    !/^\d{10}$/.test(ts) ||
    Math.abs(now - Number(ts) * 1000) > 300000 ||
    typeof sig !== 'string'
  ) {
    return null
  }
  const mac = createHmac('sha256', Buffer.from(secret.slice(6), 'base64'))
    .update(`${id}.${ts}.`)
    .update(body)
    .digest('base64')
  return sig
    .split(' ')
    .some(
      (s) =>
        /^v1,[A-Za-z0-9+/]{43}=$/.test(s) &&
        timingSafeEqual(Buffer.from(mac), Buffer.from(s.slice(3)))
    )
    ? id
    : null
}
export function envelope(
  raw: Buffer,
  h: IncomingHttpHeaders,
  secret: string | undefined,
  receivedAt: number
): WebhookEnvelope {
  const clean = (s: string) => {
    const text = redactWebhookKeys(s).replace(/v1,[a-zA-Z0-9+/]{43}=/g, '[redacted]')
    return secret
      ? text.replaceAll(secret, '[redacted]').replaceAll(secret.slice(6), '[redacted]')
      : text
  }
  const headers = Object.fromEntries(
    Object.entries(h)
      .filter(([k]) => /^(content-type|user-agent|accept|x-event-type)$/.test(k))
      .map(([k, v]) => [k, clean(String(v)).slice(0, WEBHOOK_ENVELOPE_LIMITS.maxHeaderValueLength)])
  )
  const contentType = headers['content-type'] ?? null
  const text = raw.toString()
  let body: WebhookEnvelope['body']
  if (contentType?.includes('json')) {
    const value = JSON.parse(text)
    if (!webhookBodyFits(value)) {
      throw new RangeError('Webhook body exceeds structural limits')
    }
    body = { kind: 'json', value }
  } else if (contentType?.includes('application/x-www-form-urlencoded')) {
    const values: Record<string, string | string[]> = Object.create(null)
    for (const [k, v] of new URLSearchParams(text)) {
      const prior = values[k]
      if (Array.isArray(prior)) {
        prior.push(v)
      } else {
        values[k] = prior === undefined ? v : [prior, v]
      }
    }
    body = { kind: 'form', value: values }
  } else {
    body = { kind: 'text', value: text }
  }
  return {
    headers,
    receivedAt,
    contentType,
    body: JSON.parse(clean(JSON.stringify(body))),
    truncated: false
  }
}
