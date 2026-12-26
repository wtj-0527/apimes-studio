import { networkInterfaces } from 'node:os'
import type { DesktopServer } from './desktop-host'
export function addresses(server: DesktopServer) {
  const endpoint = server.getWebSocketEndpoint()
  if (!endpoint) {
    return []
  }
  const port = new URL(endpoint).port
  const bound = server.getBoundWebSocketHost()
  return Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter(
      (a) =>
        !a.internal &&
        a.family === 'IPv4' &&
        (bound === '0.0.0.0' || bound === '::' || bound === a.address)
    )
    .slice(0, 6)
    .map((a) => `ws://${a.address}:${port}`)
}
