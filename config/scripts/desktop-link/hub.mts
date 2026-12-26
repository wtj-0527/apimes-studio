import { WebSocketServer } from 'ws'
import { once } from 'node:events'
import { writeFileSync, existsSync, readFileSync } from 'node:fs'
const [dir, address] = process.argv.slice(2)
const relay = new WebSocketServer({
  host: address,
  port: existsSync(`${dir}/port`) ? Number(readFileSync(`${dir}/port`, 'utf8')) : 0
})
setInterval(() => {
  if (existsSync(`${dir}/stop-hub`)) {
    process.exit(0)
  }
}, 100).unref()
await once(relay, 'listening')
writeFileSync(`${dir}/port`, String(relay.address().port))
relay.on('connection', (socket) => {
  socket.on('error', () => {})
  socket.on('message', (data) => {
    for (const other of relay.clients) {
      if (other !== socket) {
        other.send(data.toString())
      }
    }
  })
  if (relay.clients.size === 2) {
    for (const other of relay.clients) {
      other.send('{"ready":true}')
    }
  }
})
