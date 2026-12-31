import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import { chooseRoute } from '../../../src/main/apimes/desktop-remote/desktop-routes.ts'
import { chromium } from 'playwright'
import { PeerSocket } from '../../../src/shared/apimes/p2p/peer-socket.ts'
import { sessionPage } from '../../../src/shared/apimes/p2p/session-page.ts'
// Frames cross a local socket. The debugging protocol leaves the page more garbage than the link.
const bridge = (port: number) => `(() => {
  const socket = new WebSocket('ws://127.0.0.1:${port}')
  socket.onmessage = ({ data }) => writePeer(data)
  socket.onopen = async () => {
    for (let frames; (frames = await readPeer()); ) socket.send(JSON.stringify(frames))
    socket.close()
  }
})()`
export async function rtc(stun: string[], receive: (frame: string) => void, closed: () => void) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--disable-background-networking',
      '--disable-component-update',
      // A leak ends the page instead of hiding in uncollected garbage.
      '--js-flags=--max-old-space-size=64 --max-semi-space-size=8',
      '--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks'
    ]
  })
  const page = await browser.newPage()
  await page.evaluate('window.observeChannel=(_,pc)=>{window.pc=pc}')
  await page.evaluate(sessionPage(true, true, stun))
  const connected = once(server, 'connection')
  await page.evaluate(bridge(server.address().port))
  const [socket] = await connected
  const started = Promise.withResolvers<void>()
  let stopped = false
  const unlessStopped = (error: unknown) => {
    if (!stopped) {
      throw error
    }
  }
  socket.on('message', (data) => {
    for (const frame of JSON.parse(String(data))) {
      receive(frame)
      if (frame === 'ready') {
        started.resolve()
      }
    }
  })
  socket.on('close', closed)
  function candidates(sdp: string) {
    if (!stun.length) {
      return sdp
    }
    const lines = sdp
      .split('\r\n')
      .filter((line) => !line.startsWith('a=candidate:') || line.includes(' typ srflx '))
    if (!lines.some((line) => line.includes(' typ srflx '))) {
      throw new Error('missing NAT mapping')
    }
    return lines.join('\r\n')
  }
  let lastDiagnostics:
    | {
        connectionState: string
        iceConnectionState: string
        iceGatheringState: string
        traffic: { type: string; sent: number; received: number }[]
        candidates: unknown[]
      }
    | undefined
  const states: string[] = []
  let sampling: NodeJS.Timeout | undefined
  async function diagnostics() {
    return page.evaluate(async () => {
      const report = await window.pc.getStats()
      const candidates = []
      const traffic = []
      for (const row of report.values()) {
        if (row.type === 'transport' || row.type === 'data-channel') {
          traffic.push({ type: row.type, sent: row.bytesSent, received: row.bytesReceived })
        }
        if (['local-candidate', 'remote-candidate', 'candidate-pair'].includes(row.type)) {
          candidates.push({
            id: row.id,
            type: row.type,
            candidateType: row.candidateType,
            state: row.state,
            nominated: row.nominated,
            address: row.address,
            port: row.port,
            protocol: row.protocol,
            localCandidateId: row.localCandidateId,
            remoteCandidateId: row.remoteCandidateId,
            requestsSent: row.requestsSent,
            responsesReceived: row.responsesReceived,
            requestsReceived: row.requestsReceived,
            responsesSent: row.responsesSent
          })
        }
      }
      return {
        connectionState: window.pc.connectionState,
        iceConnectionState: window.pc.iceConnectionState,
        iceGatheringState: window.pc.iceGatheringState,
        traffic,
        candidates
      }
    })
  }
  async function sample() {
    const value = await diagnostics().catch(unlessStopped)
    if (!value) {
      return
    }
    if (value.connectionState !== 'closed' && value.iceConnectionState !== 'closed') {
      lastDiagnostics = value
    }
    const state = `${value.connectionState}/${value.iceConnectionState}`
    if (states.at(-1) !== state) {
      states.push(state)
    }
  }
  return {
    send: (frame: string) => socket.send(frame),
    ready: started.promise,
    stop: async () => {
      stopped = true
      clearInterval(sampling)
      server.close()
      await browser.close()
    },
    offer: async (offer = '') => {
      const result = candidates(await page.evaluate((sdp) => window.startPeer(sdp), offer))
      void sample()
      sampling = setInterval(() => void sample(), 1000)
      sampling.unref()
      return result
    },
    answer: (answer: string) => page.evaluate((sdp) => window.answerPeer(sdp), answer),
    diagnostics,
    lastDiagnostics: () => ({ snapshot: lastDiagnostics, states }),
    selected: () =>
      page.evaluate(async () => {
        const report = await window.pc.getStats()
        for (const row of report.values()) {
          if (row.type === 'transport' && row.selectedCandidatePairId) {
            const pair = report.get(row.selectedCandidatePairId)
            const remote = report.get(pair.remoteCandidateId)
            return {
              kind: remote.candidateType,
              protocol: remote.protocol,
              external: remote.address?.startsWith('198.18.0.')
            }
          }
        }
        throw new Error('no selected pair')
      })
  }
}

// The socket that the product gives its carriers.
export async function peerSocket(stun: string[], incoming?: (text: string) => void) {
  const engine = await rtc(
    stun,
    (frame) => socket.receive(frame),
    () => socket.close()
  )
  const socket = new PeerSocket({
    encode: () => '',
    decode: () => null,
    write: (frame) => engine.send(frame),
    dispose() {
      void engine.stop()
    }
  })
  if (incoming) {
    socket.onmessage = ({ data }) => incoming(String(data))
  }
  return { socket, engine }
}

export async function fallbackRoute(open: boolean, peers: Map<string, unknown>) {
  const fallback = await chooseRoute(
    ['peer', 'relay'],
    {
      direct: async () => null,
      peer: async () => (open ? peers.get('peer') : null),
      relay: async () => peers.get('relay')
    },
    new AbortController().signal
  )

  return fallback.route
}
