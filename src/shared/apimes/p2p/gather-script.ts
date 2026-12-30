// Page code for both ends. Some STUN servers never answer on some networks, so waiting for every
// one spent the whole limit each time. A public IPv4 address that will reach the other end is
// enough, plus two seconds: a lost first query is asked again within that, and an IPv6 address or
// one of a second network may be the only way through. `own`: this device's hardware addresses,
// where the others will be taken out of what is sent; addresses behind an overlay never count.
export const GATHER_SCRIPT = String.raw`function gatherAddresses(pc, ms, own) {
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
      const [, address, from] = / udp \d+ (\S+) \d+ typ srflx raddr (\S+)/i.exec(candidate?.candidate || '') || []
      if (!address || (own && !own.includes(from.toLowerCase()))) return
      if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|^fd7a:115c:a1e0:/i.test(from)) return
      reachable = true
      if (!address.includes(':')) grace ??= setTimeout(done, 2000)
    }
    const changed = () => { if (pc.iceGatheringState === 'complete') done() }
    const limit = setTimeout(done, ms)
    pc.addEventListener('icecandidate', seen)
    pc.addEventListener('icegatheringstatechange', changed)
  })
}`
