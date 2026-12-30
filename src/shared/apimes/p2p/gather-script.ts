// Page code for both ends. Some STUN servers never answer on some networks, so waiting for every
// one spent the whole limit each time: a public IPv4 address plus a second for the rest is enough.
export const GATHER_SCRIPT = String.raw`function gatherAddresses(pc, ms, graceMs = 1000) {
  return new Promise((resolve) => {
    let reachable = false, grace
    const done = () => {
      clearTimeout(limit)
      clearTimeout(grace)
      pc.removeEventListener('icecandidate', seen)
      pc.removeEventListener('icegatheringstatechange', changed)
      resolve(reachable || pc.iceGatheringState === 'complete')
    }
    const seen = ({ candidate }) => {
      if (reachable || !candidate || !/ udp \d+ [\d.]+ \d+ typ srflx/i.test(candidate.candidate)) return
      reachable = true
      grace = setTimeout(done, graceMs)
    }
    const changed = () => { if (pc.iceGatheringState === 'complete') done() }
    const limit = setTimeout(done, ms)
    pc.addEventListener('icecandidate', seen)
    pc.addEventListener('icegatheringstatechange', changed)
  })
}`
