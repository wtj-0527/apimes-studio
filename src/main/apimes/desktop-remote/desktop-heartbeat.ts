import {
  createRoutedWebSocketAgentSelector,
  lookupWebSocketRoute
} from '../../network/websocket-proxy-route'
import { randomBytes } from 'node:crypto'
import type WebSocket from 'ws'
export const agentFor = createRoutedWebSocketAgentSelector(lookupWebSocketRoute)
export function heartbeat(ws: WebSocket, live: () => boolean, lost: (reason: string) => void) {
  let challenge: Buffer | undefined
  let timer: NodeJS.Timeout
  const probe = (missed: number) => {
    if (!live()) {
      return lost('expired')
    }
    if (missed >= 3) {
      return lost('heartbeat_timeout')
    }
    challenge = randomBytes(12)
    ws.ping(challenge)
    timer = setTimeout(() => probe(missed + 1), 4000)
  }
  const pong = (data: Buffer) => {
    if (challenge?.equals(data)) {
      answered()
    }
  }
  const answered = () => {
    challenge = undefined
    clearTimeout(timer)
    timer = setTimeout(() => probe(0), 4000)
  }
  ws.on('pong', pong)
  answered()
  return {
    renewed: answered,
    stop() {
      clearTimeout(timer)
      ws.off('pong', pong)
    }
  }
}
