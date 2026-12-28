import type { DesktopDelivery, Payload } from './desktop-delivery'
import { operationId } from './desktop-operations'

const short = 2048
function parse(value: string) {
  const { ok, streaming, _meta } = JSON.parse(value)
  return { ok, streaming, _meta }
}

// Answers one request. When the queue is full a stream ends with an error, and the client starts it
// again from a fresh snapshot. A plain reply uses the reserve. Only a full reserve ends the session.
export function desktopReplies(
  delivery: DesktopDelivery,
  request: string,
  overflow: () => void,
  dropped?: (kind: 'reply' | 'stream') => void
) {
  let ended = false
  function unknown(meta?: unknown) {
    const id = operationId(request)
    if (!id) {
      return
    }
    const error = {
      code: 'delivery_unknown',
      message: 'The reply queue is full. Check the result before trying again.'
    }
    if (!delivery.send(JSON.stringify({ id, ok: false, error, _meta: meta }), true)) {
      overflow()
    }
  }
  return {
    text(value: string) {
      if (ended || delivery.send(value)) {
        return
      }
      const { ok, streaming, _meta } = parse(value)
      if (typeof ok !== 'boolean') {
        return
      }
      if (!streaming && value.length <= short && delivery.send(value, true)) {
        return
      }
      ended = !!streaming
      dropped?.(ended ? 'stream' : 'reply')
      unknown(_meta)
    },
    binary(bytes: Payload) {
      if (ended) {
        return false
      }
      if (!delivery.send(bytes)) {
        ended = true
        dropped?.('stream')
        unknown()
      }
      return !ended
    }
  }
}
