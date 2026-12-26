import type { DesktopDelivery } from './desktop-delivery'

export function deliverDesktopReply(delivery: DesktopDelivery, value: string) {
  if (delivery.send(value)) {
    return true
  }
  try {
    const { id, ok, _meta } = JSON.parse(value)
    if (typeof id !== 'string' || !id || id.length > 128 || typeof ok !== 'boolean') {
      return false
    }
    return delivery.send(
      JSON.stringify({
        id,
        ok: false,
        error: {
          code: 'delivery_unknown',
          message: 'The reply queue is full. Check the result before trying again.'
        },
        _meta
      })
    )
  } catch {
    return false
  }
}
