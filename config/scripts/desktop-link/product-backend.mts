import { once } from 'node:events'
import { createServer } from 'node:http'
import type { ServerResponse } from 'node:http'
// Stands in for the service that spends tickets and reports revoked sessions.
export async function reportService(grantId: string) {
  let leases = 0
  let mode: 'ok' | '429' | '502' | 'timeout' | 'revoke' = 'ok'
  const spent = new Set<string>()
  const pending = new Set<ServerResponse>()
  const release = () => {
    for (const response of pending) {
      response.destroy()
    }
    pending.clear()
  }
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) {
      body += chunk
    }
    const watch = req.url === '/desktop-watch'
    const ticket = watch ? undefined : JSON.parse(body).ticket
    if (mode === 'timeout') {
      // The backend finishes the request, but its answer is lost.
      if (ticket) {
        spent.add(ticket)
      }
      pending.add(res)
      res.once('close', () => pending.delete(res))
      return
    }
    if (mode === '429') {
      res.writeHead(429, { 'retry-after': '1' })
      res.end(JSON.stringify({ error: 'rate_limited' }))
      return
    }
    if (mode === '502') {
      res.writeHead(502)
      res.end()
      return
    }
    if (ticket) {
      if (spent.has(ticket)) {
        res.writeHead(409)
        res.end(JSON.stringify({ error: 'conflict' }))
        return
      }
      spent.add(ticket)
      leases++
    }
    setTimeout(
      () =>
        res.end(
          JSON.stringify({
            serverNow: Date.now(),
            revoked: mode === 'revoke' ? [{ grantId, revision: 2 }] : [],
            suspended: []
          })
        ),
      watch ? 1000 : 0
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    server,
    url: `http://127.0.0.1:${server.address().port}`,
    leases: () => leases,
    backend(next: typeof mode) {
      mode = next
      release()
    },
    close() {
      release()
      server.closeAllConnections()
      server.close()
    }
  }
}
