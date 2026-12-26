import {
  createRoutedWebSocketAgentSelector,
  lookupWebSocketRoute
} from '../../network/websocket-proxy-route'
import type WebSocket from 'ws'
export const agentFor = createRoutedWebSocketAgentSelector(lookupWebSocketRoute)
export function heartbeat(ws: WebSocket, live: () => boolean, lost: (reason: string) => void) {
  let timer: NodeJS.Timeout
  const probe = (missed: number) => {
    if (!live()) {
      return lost('expired')
    }
    if (missed >= 3) {
      return lost('heartbeat_timeout')
    }
    ws.ping()
    timer = setTimeout(() => probe(missed + 1), 4000)
  }
  const answered = () => {
    clearTimeout(timer)
    timer = setTimeout(() => probe(0), 4000)
  }
  ws.on('pong', answered)
  answered()
  return {
    renewed: answered,
    stop() {
      clearTimeout(timer)
      ws.off('pong', answered)
    }
  }
}
