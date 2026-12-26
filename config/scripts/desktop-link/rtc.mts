import { chooseRoute } from '../../../src/main/apimes/desktop-remote/desktop-routes.ts'
import { chromium } from 'playwright'
import { sessionPage } from '../../../src/shared/apimes/p2p/session-page.ts'
export async function rtc(stun: string[], incoming: (text: string) => void) {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-features=WebRtcHideLocalIpsWithMdns'
    ]
  })
  const page = await browser.newPage()
  await page.evaluate('window.observeChannel=(_,pc)=>{window.pc=pc}')
  await page.evaluate(sessionPage(true, true, stun))
  const send = (raw: string) => page.evaluate((v) => window.writePeer(`t${v}`), raw)
  const started = Promise.withResolvers<void>()
  let stopped = false
  const unlessStopped = (error: unknown) => {
    if (!stopped) {
      throw error
    }
  }
  async function pump() {
    while (!stopped) {
      const frames = await page.evaluate('readPeer()')
      if (!frames) {
        break
      }
      for (const f of frames) {
        if (f === 'ready') {
          started.resolve()
        } else if (f.startsWith('t')) {
          incoming(f.slice(1))
        }
      }
    }
  }
  void pump().catch(() => {
    if (!stopped) {
      started.reject(new Error('closed'))
    }
  })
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
        candidates: unknown[]
      }
    | undefined
  const states: string[] = []
  let sampling: NodeJS.Timeout | undefined
  async function diagnostics() {
    return page.evaluate(async () => {
      const report = await window.pc.getStats()
      const candidates = []
      for (const row of report.values()) {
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
    send,
    ready: started.promise,
    post: (raw: string) => void send(raw).catch(unlessStopped),
    stop: async () => {
      stopped = true
      clearInterval(sampling)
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
