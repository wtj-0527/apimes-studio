import {
  createRoutedWebSocketAgentSelector,
  lookupWebSocketRoute
} from '../../network/websocket-proxy-route'
import { randomBytes } from 'node:crypto'
import type WebSocket from 'ws'
import type { Socket } from './desktop-authenticate'
import { NetworkProbe } from '#shared/apimes/link-path/desktop-network-probe'
export const agentFor = createRoutedWebSocketAgentSelector(lookupWebSocketRoute)
export function heartbeat(ws: WebSocket, live: () => boolean, lost: (reason: string) => void) {
  let challenge: Buffer | undefined
  let timer: NodeJS.Timeout
  let last = performance.now()
  const network = new NetworkProbe(() => lost('network_changed'))
  const heard = () => {
    last = performance.now()
    network.heard()
  }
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
    heard()
    if (network.answered(data.toString()) || challenge?.equals(data)) {
      answered()
    }
  }
  const answered = () => {
    challenge = undefined
    clearTimeout(timer)
    timer = setTimeout(() => probe(0), 4000)
  }
  ws.on('message', heard)
  ws.on('pong', pong)
  answered()
  return {
    renewed: answered,
    silentMs: () => performance.now() - last,
    probe: () => network.start((id) => ws.ping(id)),
    stop() {
      clearTimeout(timer)
      network.stop()
      ws.off('pong', pong)
      ws.off('message', heard)
    }
  }
}
// Links without a session have no heartbeat of their own. Every WebSocket server answers a ping.
export function socketProbe(socket: Socket, lost: () => void) {
  if (!('ping' in socket)) {
    return undefined
  }
  const network = new NetworkProbe(lost)
  socket.on('pong', (data) => network.answered(data.toString()))
  socket.on('message', () => network.heard())
  socket.once('close', () => network.stop())
  return () => network.start((id) => socket.ping(id))
}
