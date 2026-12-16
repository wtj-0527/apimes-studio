// Plain JS run inside the hidden diagnostics page (Chromium's own WebRTC); main drives it with
// executeJavaScript. A string, not a function's source, so bundler helpers never leak into it.
export const P2P_DIAGNOSTICS_PAGE_SCRIPT = String.raw`(() => {
  const sessions = new Map()
  const CHUNK = 64 * 1024
  const payload = new Uint8Array(CHUNK).map((_, i) => (i * 131) & 0xff)
  const closeSession = (id) => {
    const session = sessions.get(id)
    if (session) {
      clearTimeout(session.timer)
      session.pc.close()
      sessions.delete(id)
    }
  }
  const serveChannel = (channel) => {
    channel.binaryType = 'arraybuffer'
    channel.bufferedAmountLowThreshold = 1024 * 1024
    const sendBulk = (total) => {
      let sent = 0
      const pump = () => {
        while (sent < total && channel.readyState === 'open') {
          if (channel.bufferedAmount > 4 * 1024 * 1024) {
            channel.onbufferedamountlow = () => {
              channel.onbufferedamountlow = null
              pump()
            }
            return
          }
          const n = Math.min(CHUNK, total - sent)
          channel.send(n === CHUNK ? payload : payload.slice(0, n))
          sent += n
        }
        if (channel.readyState === 'open') {
          channel.send(JSON.stringify({ t: 'bulk-done', bytes: sent }))
        }
      }
      pump()
    }
    channel.onmessage = (event) => {
      if (typeof event.data !== 'string') return
      let message
      try {
        message = JSON.parse(event.data)
      } catch {
        return
      }
      if (message.t === 'ping') {
        channel.send(JSON.stringify({ t: 'pong', n: message.n }))
      } else if (message.t === 'bulk' && typeof message.bytes === 'number' && message.bytes > 0 && message.bytes <= 64 * 1024 * 1024) {
        sendBulk(message.bytes)
      }
    }
  }
  const open = async (args) => {
    closeSession(args.sessionId)
    const pc = new RTCPeerConnection({ iceServers: [{ urls: args.stunUrls }] })
    const timer = setTimeout(() => closeSession(args.sessionId), args.ttlMs)
    sessions.set(args.sessionId, { pc, timer })
    pc.ondatachannel = (event) => serveChannel(event.channel)
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') closeSession(args.sessionId)
    }
    await pc.setRemoteDescription({ type: 'offer', sdp: args.offerSdp })
    await pc.setLocalDescription(await pc.createAnswer())
    const complete = await new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') return resolve(true)
      const deadline = setTimeout(() => resolve(false), args.gatherMs)
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') {
          clearTimeout(deadline)
          resolve(true)
        }
      }
    })
    return { answerSdp: pc.localDescription ? pc.localDescription.sdp : '', complete }
  }
  // NAT mapping comes from a throwaway offer: an answerer that connects at once (same LAN) stops
  // gathering before its STUN answers arrive, which would read as no STUN response.
  const probe = async (args) => {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: args.stunUrls }] })
    const lines = []
    pc.onicecandidate = (event) => { if (event.candidate) lines.push(event.candidate.candidate) }
    pc.createDataChannel('probe')
    await pc.setLocalDescription(await pc.createOffer())
    await new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') return resolve()
      setTimeout(resolve, args.gatherMs)
      pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') resolve() }
    })
    pc.close()
    return lines
  }
  globalThis.__apimesP2p = { open, close: closeSession, probe }
})()`
