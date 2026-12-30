import { runInNewContext } from 'node:vm'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionPage } from './session-page'

afterEach(() => vi.useRealTimers())

const LOCAL = 'candidate:1 1 udp 2122 a1b2.local 5000 typ host'
const PUBLIC = 'candidate:3 1 udp 1686 203.0.113.7 6000 typ srflx raddr 192.168.1.5 rport 5000'

function startPage(own?: string[]) {
  vi.useFakeTimers()
  const pc = Object.assign(new EventTarget(), {
    iceGatheringState: 'gathering',
    localDescription: { sdp: 'offer' },
    createDataChannel: () => new EventTarget(),
    createOffer: async () => ({}),
    setLocalDescription: async () => {}
  })
  const window: { startPeer?: (offer?: string, own?: string[]) => Promise<string> } = {}
  runInNewContext(sessionPage(true), {
    window,
    setTimeout,
    clearTimeout,
    RTCPeerConnection: function RTCPeerConnection() {
      return pc
    }
  })
  let offer: string | undefined
  void window.startPeer?.(undefined, own).then((sdp) => (offer = sdp))
  const found = (candidate: string) =>
    pc.dispatchEvent(Object.assign(new Event('icecandidate'), { candidate: { candidate } }))
  return { found, offer: () => offer }
}

it('offers soon after a public IPv4 address, though a STUN server never answers', async () => {
  const page = startPage()
  page.found(LOCAL)
  page.found('candidate:2 1 udp 1686 2001:db8::1 5000 typ srflx raddr :: rport 0')
  await vi.advanceTimersByTimeAsync(2500)
  expect(page.offer()).toBeUndefined()
  page.found(PUBLIC)
  // An IPv6 address, or one of a second network, may still be on its way.
  await vi.advanceTimersByTimeAsync(1500)
  expect(page.offer()).toBeUndefined()
  await vi.advanceTimersByTimeAsync(500)
  expect(page.offer()).toBe('offer')
})

it('waits on for an address a teammate may be told, not one of a proxy or VPN', async () => {
  const page = startPage(['192.168.1.5'])
  page.found('candidate:2 1 udp 1686 198.51.100.9 6001 typ srflx raddr 198.18.0.1 rport 5001')
  page.found('candidate:4 1 udp 1686 198.51.100.9 6002 typ srflx raddr 100.101.2.3 rport 5002')
  await vi.advanceTimersByTimeAsync(2400)
  expect(page.offer()).toBeUndefined()
  page.found(PUBLIC)
  await vi.advanceTimersByTimeAsync(2000)
  expect(page.offer()).toBe('offer')
})

it('still offers what it has when no public address arrives', async () => {
  const page = startPage()
  page.found(LOCAL)
  await vi.advanceTimersByTimeAsync(4900)
  expect(page.offer()).toBeUndefined()
  await vi.advanceTimersByTimeAsync(100)
  expect(page.offer()).toBe('offer')
})
