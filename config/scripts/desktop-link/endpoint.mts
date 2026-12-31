import { measure } from './measure.mts'
import { finish } from './finish.mts'
import { authorization } from './endpoint-authorization.mts'
import { smallMessages } from './small-messages.mts'
import { largeTransfers } from './large-transfers.mts'
import { WebSocket, WebSocketServer } from 'ws'
import { once } from 'node:events'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { DesktopDelivery } from '../../../src/shared/apimes/link-path/desktop-delivery.ts'
import { DesktopPath } from '../../../src/shared/apimes/link-path/desktop-path.ts'
import { carriers } from './links.mts'
import { peerSocket, fallbackRoute } from './rtc.mts'
import assert from 'node:assert/strict'
const [dir, side, scenario, hub, direct, seconds] = process.argv.slice(2)
const host = side === 'host'
const usePeer = ['soak', 'nat', 'udp', 'symmetric', 'peer', 'switch'].includes(scenario)
const useDirect = ['soak', 'tcp', 'direct', 'switch'].includes(scenario)
const isolated = hub !== '127.0.0.1'
const duration = Number(seconds) * 1000
const soak = scenario === 'soak' || (!isolated && ['peer', 'direct', 'relay'].includes(scenario))
const fault = process.argv[8]
const weak = scenario === 'udp'
const loaded = soak || (isolated && ['direct', 'peer', 'udp'].includes(scenario))
const stalled = loaded && !weak
const large = largeTransfers({ brief: !soak, ...(weak && { limit: 90000, pause: 30000 }) })
const { execute, sample, record, qualify, counters } = measure(dir, side, soak, () => ({
  side,
  scenario,
  route,
  selected,
  checkpoint,
  completed,
  issued,
  writes,
  activations,
  peak,
  ...large.stats,
  ...small.stats,
  ms: performance.now() - begin
}))
let outageStart: number | undefined
if (soak) {
  setInterval(sample, 60000).unref()
}
const relay = new WebSocket(`ws://${hub}:${readFileSync(`${dir}/port`, 'utf8')}`)
relay.once('close', () => {
  outageStart = performance.now()
})
const { peers, register, arrive } = carriers(relay)
let checkpoint = 0
let selected
let route = usePeer ? 'peer' : useDirect ? 'direct' : 'relay'
let completed = 0,
  issued = 0,
  writes = 0,
  activations = 0,
  peak = 0
const started = Promise.withResolvers<void>()
const fail = () => {
  throw new Error('continuity failure')
}
const auth = authorization(side, () => route, fail)
auth.start()
const delivery = new DesktopDelivery(
  side,
  (body) => {
    const message = JSON.parse(String(body))
    if (small.receive(message)) {
      return
    }
    const { id, verify, size, data } = message
    large.verify(id, data)
    if (host) {
      writes = execute(id, writes, auth.live, fault)
      if (verify) {
        checkpoint = writes
      }
      assert(delivery.send(JSON.stringify({ id, ok: true, verify, ...large.reply(id, size) })))
    } else {
      assert.equal(id, String(++completed))
      if (verify) {
        checkpoint = completed
      }
    }
  },
  fail
)
const small = smallMessages((body) => delivery.send(body))
const path = new DesktopPath(side, 'isolated', readFileSync(`${dir}/seed`, 'utf8'), delivery, {
  live: () => auth.live,
  online: () => auth.online,
  expire: fail,
  lost: (reason, silentMs) => {
    console.error(
      JSON.stringify({ side, scenario, route, reason, silentMs, issued, completed, writes })
    )
    counters.disconnects++
    counters.reason = 'path_lost'
    if (soak) {
      record()
    }
    fail()
  },
  suspect: () => {},
  active: (p) => {
    route = p.route
    activations++
    started.resolve()
  }
})
function receive(name, raw) {
  const deliver = () => arrive(name, raw, (carrier, body) => path.receive(carrier, body))
  return stalled ? large.receive(raw, deliver) : deliver()
}
let data: WebSocket | undefined
let listener: WebSocketServer | undefined
const connected = Promise.withResolvers<void>()
function attach(socket: WebSocket) {
  data = socket
  register('direct', socket)
  socket.on('message', (value) => receive('direct', value.toString()))
  connected.resolve()
}
if (host && useDirect) {
  listener = new WebSocketServer({ host: direct, port: 0 })
  listener.on('connection', attach)
  await once(listener, 'listening')
}
let browser
const paired = Promise.withResolvers<void>()
const pending = []
const message = async (data) => {
  const packet = JSON.parse(String(data))
  if (packet.ready) {
    paired.resolve()
  }
  if (packet.start) {
    pending.push(packet.start)
  }
  if (packet.data) {
    receive('relay', packet.data)
  }
  if (packet.offer) {
    relay.send(JSON.stringify({ answer: await browser.offer(packet.offer) }))
  }
  if (packet.answer) {
    await browser.answer(packet.answer)
  }
  if (packet.port) {
    const socket = new WebSocket(`ws://${direct}:${packet.port}`)
    await once(socket, 'open')
    attach(socket)
  }
}
relay.on('message', message)
await paired.promise
if (useDirect && host) {
  relay.send(JSON.stringify({ port: listener.address().port }))
}
if (useDirect) {
  await connected.promise
}
if (usePeer) {
  const stun = isolated ? [`stun:${hub}:3478`] : []
  const peer = await peerSocket(stun, (body) => receive('peer', body))
  browser = peer.engine
  register('peer', peer.socket)
  relay.send(JSON.stringify({ start: 'browser' }))
  while (!pending.length) {
    await delay(20)
  }
  if (!host) {
    relay.send(JSON.stringify({ offer: await browser.offer() }))
  }
  const open = await Promise.race([
    browser.ready.then(() => true),
    delay(16000, false, { ref: false })
  ])
  if (scenario === 'symmetric') {
    assert.equal(open, false)
    route = await fallbackRoute(open, peers)
    assert.equal(route, 'relay')
  } else {
    if (!open) {
      console.error(JSON.stringify({ side, route, peerDiagnostics: browser.lastDiagnostics() }))
      throw new Error('peer_open_failed')
    }
    selected = await browser.selected()
    if (isolated) {
      assert(selected.external && ['srflx', 'prflx'].includes(selected.kind))
      assert.equal(selected.protocol, 'udp')
    }
  }
}
if (!host) {
  path.propose(peers.get(route))
}
await started.promise
writeFileSync(`${dir}/${side}-ready`, '')
const begin = performance.now()
if (weak) {
  setInterval(() => {
    const snapshot = browser.lastDiagnostics().snapshot
    console.log(
      JSON.stringify({
        side,
        elapsedMs: Math.round(performance.now() - begin),
        silentMs: path.heartbeat.silentMs,
        suspected: path.heartbeat.suspected,
        confirmed: delivery.confirmed,
        state: snapshot?.connectionState,
        traffic: snapshot?.traffic
      })
    )
  }, 1000).unref()
}
if (soak) {
  sample()
  setInterval(record, 5000).unref()
  small.start()
}
const samples = []
let uploading = false
let next = begin
const cycle = ['direct', 'relay', 'peer', 'relay', 'direct', 'peer']
let switched = 0
// About every five minutes, and once in a run of two minutes.
const rebind = () => (duration < 300000 ? 60000 : 295000) + Math.random() * 5000
let nextChange = begin + rebind()
if (host) {
  while (!existsSync(`${dir}/done`)) {
    await delay(100)
    peak = Math.max(peak, delivery.bytes)
  }
} else {
  while (performance.now() - begin < duration || (scenario === 'switch' && switched < 600)) {
    const change = soak && performance.now() >= nextChange
    if (
      !change &&
      performance.now() >= next &&
      issued === completed &&
      (scenario !== 'switch' || issued === switched || switched === 600)
    ) {
      assert(auth.live && path.active)
      const verify = !checkpoint && performance.now() - begin >= 86400000
      const id = String(++issued)
      const upload = weak && existsSync(`${dir}/upload`)
      if (upload && !uploading) {
        writeFileSync(`${dir}/upload-started`, '')
      }
      uploading = upload
      const load = upload ? large.upload(issued) : loaded ? large.request(issued) : {}
      large.started()
      assert(delivery.send(JSON.stringify({ id, method: 'write', verify, ...load })))
      peak = Math.max(peak, delivery.bytes)
      next = performance.now() + (upload || scenario === 'switch' ? 0 : 250)
    }
    if (((scenario === 'switch' && switched < 600) || change) && issued === completed) {
      nextChange = performance.now() + rebind()
      const name = scenario === 'switch' || scenario === 'soak' ? cycle[switched % 6] : route
      const count = activations
      const start = performance.now()
      register(name)
      large.started()
      path.propose(peers.get(name))
      while (activations === count) {
        large.unstuck()
        await delay(1)
      }
      samples.push(performance.now() - start)
      switched++
    }
    if (issued !== completed) {
      large.unstuck()
    }
    if (performance.now() - begin > duration + 300000) {
      fail()
    }
    await delay(scenario === 'switch' ? 1 : 10)
  }
  while (issued !== completed) {
    large.unstuck()
    await delay(10)
  }
  if (soak) {
    large.started()
    small.stop()
    while (!(await Promise.race([small.ended.then(() => true), delay(100)]))) {
      large.unstuck()
    }
  }
  assert(issued > 0 && (!loaded || large.stats.large))
  writeFileSync(`${dir}/done`, String(completed))
}
await delay(250)
if (!soak) {
  assert.equal(activations, scenario === 'switch' ? 601 : 1)
}
if (isolated && (scenario === 'direct' || scenario === 'peer')) {
  assert(outageStart && performance.now() - outageStart >= duration - 12000)
  assert(host ? writes >= duration / 1000 : completed >= duration / 1000)
}
assert(!stalled || duration < 60000 || large.stats.stalls, 'no stalls')
if (soak) {
  qualify(duration, host ? writes : completed)
}
if (host) {
  assert.equal(writes, Number(readFileSync(`${dir}/done`, 'utf8')))
}
const p95 = samples.sort((a, b) => a - b)[Math.floor(samples.length * 0.95)]
if (p95) {
  assert(p95 < 500)
}
record(p95)
await finish(dir, host, path)
auth.close()
await browser?.stop()
listener?.close()
data?.terminate()
relay.terminate()
process.exit(0)
