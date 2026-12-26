import type { RuntimeRpcResponse } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { isRuntimeReplyLostError } from '../../../../shared/remote-runtime/remote-runtime-client-error-classification'
import { desktopEndpoint } from '../../../apimes/desktop-remote/desktop-links'
import { recordDesktopLink } from '../../../observability/desktop-link-history'

// By environment: its terminals share one stream, so they are lost and restored together.
const lostAt = new Map<string, number>()

function lose(environmentId: string, reason: 'queue_full' | 'connection_closed'): void {
  if (!lostAt.has(environmentId)) {
    lostAt.set(environmentId, performance.now())
    recordDesktopLink('terminal-lost', { side: 'device', reason })
  }
}

/** Notes in the desktop link history when a linked computer's terminals drop and come back. */
export function watchDesktopTerminals(environmentId: string, endpoint: string, method: string) {
  if (method !== 'terminal.multiplex' || !desktopEndpoint(endpoint)) {
    return null
  }
  return {
    onResponse(response: RuntimeRpcResponse<unknown>): void {
      if (!response.ok) {
        if (isRuntimeReplyLostError(response.error)) {
          lose(environmentId, 'queue_full')
        }
        return
      }
      const since = lostAt.get(environmentId)
      const { result } = response
      if (
        since !== undefined &&
        result &&
        typeof result === 'object' &&
        'type' in result &&
        result.type === 'subscribed'
      ) {
        lostAt.delete(environmentId)
        const recoveryMs = performance.now() - since
        recordDesktopLink('terminal-restored', { side: 'device', recoveryMs })
      }
    },
    onClose: () => lose(environmentId, 'connection_closed')
  }
}
