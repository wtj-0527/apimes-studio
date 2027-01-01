import type WebSocket from 'ws'

export function noDelay(socket: WebSocket): void {
  const transport = (socket as WebSocket & { _socket?: { setNoDelay: (enabled: boolean) => void } })
    ._socket
  transport?.setNoDelay(true)
}

// Handle ws receiver errors or they crash the process; ws already closes the socket.
export function guardSocketErrors(socket: WebSocket, kind: string): void {
  socket.on('error', (error) => {
    console.warn(`[apimes-relay] ${kind} socket error: ${error.message}`)
  })
}
