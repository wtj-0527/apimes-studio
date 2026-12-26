import { measure } from './measure.mts'
import { finish } from './finish.mts'
import { WebSocket, WebSocketServer } from 'ws'
import { once } from 'node:events'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { DesktopDelivery } from '../../../src/main/apimes/desktop-remote/desktop-delivery.ts'
import { DesktopPath, type Carrier } from '../../../src/main/apimes/desktop-remote/desktop-path.ts'
import { DesktopAuthorization } from '../../../src/main/apimes/desktop-remote/desktop-authorization.ts'
import { rtc, fallbackRoute } from './rtc.mts'
import assert from 'node:assert/strict'
const [dir, side, scenario, hub, direct, seconds] = process.argv.slice(2)
const host = side === 'host'
const usePeer = ['soak', 'nat', 'udp', 'symmetric', 'peer', 'switch'].includes(scenario)
const useDirect = ['soak', 'tcp', 'direct', 'switch'].includes(scenario)
const isolated = hub !== '127.0.0.1'
const duration = Number(seconds) * 1000
const soak = scenario === 'soak' || (!isolated && ['peer', 'direct', 'relay'].includes(scenario))
const fault = process.argv[8]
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
const peers = new Map<string, Carrier>()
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
const auth = new DesktopAuthorization(
  {
    enabled: () => true,
    async request(action, body, operationId) {
      const serverNow = Date.now()
      if (action === 'watch') {
        await delay(10000)
        return { serverNow, changed: false }
      }
      return {
        ...body,
        side,
        operationId,
        serverNow,
        expiresAt: serverNow + 30000,
        planExpiresAt: serverNow + 300000,
        offlineUntil: serverNow + 300000
      }
    }
  },
  'fixture',
  'fixture',
  side,
  () => route,
  fail
)
auth.start()
const delivery = new DesktopDelivery(
  side,
  (body) => {
    const { id, verify } = JSON.parse(String(body))
    if (host) {
      writes = execute(id, writes, auth.live, fault)
      if (verify) {
        checkpoint = writes
      }
      assert(delivery.send(JSON.stringify({ id, ok: true, verify })))
    } else {
      assert.equal(id, String(++completed))
      if (verify) {
        checkpoint = completed
      }
    }
  },
  fail
)
const path = new DesktopPath(side, 'isolated', readFileSync(`${dir}/seed`, 'utf8'), delivery, {
  live: () => auth.live,
  online: () => auth.online,
  expire: fail,
  lost: () => {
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
function register(name, send) {
  peers.set(name, {
    route: name,
    transcript: `${name}-fixture`,
    send,
    close: () => {},
    busy: () => false
  })
}
function receive(name, body) {
  const wire = JSON.parse(body)
  if (wire.type === 'bind') {
    register(name, peers.get(name).send)
  }
  path.receive(peers.get(name), body)
}
let data: WebSocket | undefined
let listener: WebSocketServer | undefined
const connected = Promise.withResolvers<void>()
function attach(socket: WebSocket) {
  data = socket
  register('direct', (body) => socket.send(body))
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
register('relay', (body) => relay.send(JSON.stringify({ data: body })))
await paired.promise
if (useDirect && host) {
  relay.send(JSON.stringify({ port: listener.address().port }))
}
if (useDirect) {
  await connected.promise
}
if (usePeer) {
  const stun = isolated ? [`stun:${hub}:3478`] : []
  browser = await rtc(stun, (body) => receive('peer', body))
  register('peer', browser.post)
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
      assert(selected.external)
      assert(['srflx', 'prflx'].includes(selected.kind))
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
if (soak) {
  sample()
  setInterval(record, 5000).unref()
}
const samples = []
let next = begin
const cycle = ['direct', 'relay', 'peer', 'relay', 'direct', 'peer']
let switched = 0
let nextChange = begin + 295000 + Math.random() * 5000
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
      assert(delivery.send(JSON.stringify({ id: String(++issued), method: 'write', verify })))
      peak = Math.max(peak, delivery.bytes)
      next = performance.now() + (scenario === 'switch' ? 0 : 250)
    }
    if (((scenario === 'switch' && switched < 600) || change) && issued === completed) {
      nextChange = performance.now() + 295000 + Math.random() * 5000
      const name = scenario === 'switch' || scenario === 'soak' ? cycle[switched % 6] : route
      const count = activations
      const start = performance.now()
      register(name, peers.get(name).send)
      path.propose(peers.get(name))
      while (activations === count) {
        await delay(1)
      }
      samples.push(performance.now() - start)
      switched++
    }
    if (performance.now() - begin > duration + 300000) {
      fail()
    }
    await delay(scenario === 'switch' ? 1 : 10)
  }
  for (let i = 0; i < 500 && issued !== completed; i++) {
    await delay(10)
  }
  assert(issued > 0 && completed === issued)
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
