// APIMes fork layer: the page a hidden WebView runs for the P2P diagnostic. The WebView brings the
// platform's own WebRTC (WKWebView on iOS, Chromium on Android), so the app adds no native module.
// RN drives it with `__p2p.handle(message)`; it answers through ReactNativeWebView.postMessage.
export const P2P_DIAGNOSTICS_PAGE_HTML = String.raw`<!doctype html><html><head><meta charset="utf-8"></head><body><script>
(() => {
  let pc = null
  let channel = null
  const post = (message) => window.ReactNativeWebView.postMessage(JSON.stringify(message))
  const fail = (stage, error) => post({ t: 'error', stage, detail: String(error && error.message || error) })
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const withTimeout = (promise, ms) => Promise.race([promise, wait(ms).then(() => { throw new Error('timeout') })])
  const nextMessage = (filter) => new Promise((resolve) => {
    const previous = channel.onmessage
    channel.onmessage = (event) => {
      if (filter(event)) {
        channel.onmessage = previous
        resolve(event)
      } else if (previous) {
        previous(event)
      }
    }
  })
  const selectedPair = async () => {
    const stats = await pc.getStats()
    let pair = null
    stats.forEach((s) => {
      if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId)
    })
    if (!pair) stats.forEach((s) => { if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') pair = s })
    if (!pair) return null
    const local = stats.get(pair.localCandidateId) || {}
    const remote = stats.get(pair.remoteCandidateId) || {}
    const address = remote.address || remote.ip || local.address || local.ip || ''
    return {
      local: local.candidateType || 'unknown',
      remote: remote.candidateType || 'unknown',
      family: address ? (address.includes(':') ? 'v6' : 'v4') : 'unknown'
    }
  }
  const start = async (m) => {
    pc = new RTCPeerConnection({ iceServers: m.stunUrls.length ? [{ urls: m.stunUrls }] : [] })
    channel = pc.createDataChannel(m.download?'ranges':'diag', { ordered: true })
    channel.binaryType = 'arraybuffer'
    await pc.setLocalDescription(await pc.createOffer())
    await new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') return resolve()
      setTimeout(resolve, m.gatherMs)
      pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') resolve() }
    })
    post({ t: 'offer', sdp: pc.localDescription.sdp })
  }
  const answer = async (m) => {
    const began = Date.now()
    await pc.setRemoteDescription({ type: 'answer', sdp: m.sdp })
    try {
      await withTimeout(new Promise((resolve, reject) => {
        if (channel.readyState === 'open') return resolve()
        channel.onopen = resolve
        pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') reject(new Error('failed')) }
      }), m.connectMs)
    } catch (error) {
      return fail('connect', error)
    }
    if (m.download) {
      let range = null
      channel.onclose = channel.onerror = () => fail('transfer','closed')
      channel.onmessage = ({data}) => {
        try {
          if (typeof data === 'string') {
            const {id,size} = JSON.parse(data)
            if (range || !Number.isSafeInteger(id) || !Number.isInteger(size) || size<1 || size>393216) throw Error()
            range = {id,size,received:0,parts:[]}
            return
          }
          if (!range || !(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength>16384 || range.parts.length>=24) throw Error()
          range.received+=data.byteLength
          if (range.received>range.size) throw Error()
          range.parts.push(String.fromCharCode(...new Uint8Array(data)))
          if (range.received===range.size) {
            post({t:'range',id:range.id,data:btoa(range.parts.join(''))})
            range=null
          }
        } catch { channel.close(); fail('transfer','invalid') }
      }
      post({t:'connected'})
      return
    }
    const connectMs = Date.now() - began
    try {
      const rtts = []
      for (let n = 0; n < 7; n++) {
        const sent = Date.now()
        const reply = nextMessage((e) => typeof e.data === 'string' && JSON.parse(e.data).n === n)
        channel.send(JSON.stringify({ t: 'ping', n }))
        await withTimeout(reply, 5000)
        rtts.push(Date.now() - sent)
      }
      rtts.sort((a, b) => a - b)
      let received = 0
      const bulkStart = Date.now()
      const done = new Promise((resolve) => {
        channel.onmessage = (event) => {
          if (typeof event.data === 'string') {
            if (JSON.parse(event.data).t === 'bulk-done') resolve()
          } else {
            received += event.data.byteLength
          }
        }
      })
      channel.send(JSON.stringify({ t: 'bulk', bytes: m.bulkBytes }))
      await withTimeout(done, 60000)
      if (received !== m.bulkBytes) throw new Error("incomplete")
      const seconds = Math.max(1, Date.now() - bulkStart) / 1000
      post({
        t: 'result',
        connectMs,
        pair: await selectedPair(),
        rttMs: rtts[Math.floor(rtts.length / 2)],
        mbps: received / 1048576 / seconds
      })
    } catch (error) {
      fail('measure', error)
    }
  }
  window.__p2p = {
    handle: (m) => {
      if (m.t === 'start') start(m).catch((e) => fail('gather', e))
      else if (m.t === 'answer') answer(m).catch((e) => fail('connect', e))
      else if (m.t === 'stop' && pc) { pc.close(); pc = null }
    }
  }
  post({ t: 'ready', webrtc: typeof RTCPeerConnection === 'function' })
})()
</script></body></html>`
