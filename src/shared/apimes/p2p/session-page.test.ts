import { runInNewContext } from 'node:vm'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionPage } from './session-page'

afterEach(() => vi.useRealTimers())

function startPage() {
  vi.useFakeTimers()
  const pc = Object.assign(new EventTarget(), {
    iceGatheringState: 'gathering',
    localDescription: { sdp: 'offer' },
    createDataChannel: () => new EventTarget(),
    createOffer: async () => ({}),
    setLocalDescription: async () => {}
  })
  const window: { startPeer?: () => Promise<string> } = {}
  runInNewContext(sessionPage(true), {
    window,
    setTimeout,
    clearTimeout,
    RTCPeerConnection: function RTCPeerConnection() {
      return pc
    }
  })
  let offer: string | undefined
  void window.startPeer?.().then((sdp) => (offer = sdp))
  const found = (candidate: string) =>
    pc.dispatchEvent(Object.assign(new Event('icecandidate'), { candidate: { candidate } }))
  return { found, offer: () => offer }
}

it('offers once a public IPv4 address is known, though a STUN server never answers', async () => {
  const page = startPage()
  page.found('candidate:1 1 udp 2122 a1b2.local 5000 typ host')
  page.found('candidate:2 1 udp 1686 2001:db8::1 5000 typ srflx raddr :: rport 0')
  await vi.advanceTimersByTimeAsync(3000)
  expect(page.offer()).toBeUndefined()
  page.found('candidate:3 1 udp 1686 203.0.113.7 6000 typ srflx raddr 0.0.0.0 rport 0')
  await vi.advanceTimersByTimeAsync(1000)
  expect(page.offer()).toBe('offer')
})

it('still offers what it has when no public address arrives', async () => {
  const page = startPage()
  await vi.advanceTimersByTimeAsync(5000)
  expect(page.offer()).toBe('offer')
})
