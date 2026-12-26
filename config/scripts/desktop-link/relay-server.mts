import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

let mode = 'ok'
const revoked = new Set<string>()
const backend = createServer(async (req, res) => {
  if (req.url === '/desktop-mode') {
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(Buffer.from(chunk))
    }
    const value = JSON.parse(Buffer.concat(chunks).toString() || '{}')
    if (value.mode) {
      mode = value.mode
    }
    if (value.grantId && value.mode === 'revoke') {
      revoked.add(value.grantId)
    }
    res.end(JSON.stringify({ mode }))
    return
  }
  if (req.url !== '/desktop-consume' && req.url !== '/desktop-watch') {
    res.writeHead(404).end()
    return
  }
  if (mode === 'timeout') {
    await new Promise(() => {})
  }
  if (mode === '429') {
    res.writeHead(429).end()
    return
  }
  if (mode === '502') {
    res.writeHead(502).end()
    return
  }
  res.end(JSON.stringify({ serverNow: Date.now(), revoked: [...revoked], suspended: [] }))
})
backend.listen(0, '127.0.0.1')
await once(backend, 'listening')
const port = (backend.address() as { port: number }).port
const relay = spawn('pnpm', ['--dir', 'cloud/apps/relay', 'dev'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    APIMES_STUDIO_RELAY_PUBLIC_URL: `http://127.0.0.1:${port}`,
    APIMES_STUDIO_RELAY_CELL_URL: `http://127.0.0.1:${port}`,
    APIMES_STUDIO_RELAY_AUTH_ISSUER: `http://127.0.0.1:${port}`,
    APIMES_STUDIO_RELAY_JWKS_URL: `http://127.0.0.1:${port}/jwks`,
    APIMES_STUDIO_RELAY_ASSIGNMENT_SIGNING_KEY: 'desktop-link-fixture-signing-key-0123456789012345',
    APIMES_STUDIO_RELAY_DESKTOP_ENABLED: 'true',
    APIMES_STUDIO_RELAY_ROLE: 'combined'
  }
})
const stop = () => {
  relay.kill('SIGTERM')
  backend.close()
}
process.once('SIGTERM', stop)
process.once('SIGINT', stop)
console.log(
  JSON.stringify({
    backend: port,
    relay: 'cloud/apps/relay/src/index.ts',
    commands: ['ok', '429', '502', 'timeout', 'revoke']
  })
)
await once(relay, 'exit')
