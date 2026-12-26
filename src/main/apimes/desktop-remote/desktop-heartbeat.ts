import {
  createRoutedWebSocketAgentSelector,
  lookupWebSocketRoute
} from '../../network/websocket-proxy-route'
import type WebSocket from 'ws'
export const agentFor = createRoutedWebSocketAgentSelector(lookupWebSocketRoute)
export function heartbeat(
  ws: WebSocket,
  live: () => boolean,
  lost: (reason: string) => void,
  independentData: () => boolean
) {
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
  // On a separate data path, relay traffic (including lease acknowledgments) proves liveness.
  const traffic = () => {
    if (independentData()) {
      answered()
    }
  }
  ws.on('message', traffic)
  ws.on('pong', answered)
  answered()
  return () => {
    clearTimeout(timer)
    ws.off('message', traffic)
    ws.off('pong', answered)
  }
}
