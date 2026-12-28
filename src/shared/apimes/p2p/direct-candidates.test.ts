import { expect, it } from 'vitest'
import { withoutVirtualCandidates } from './direct-candidates'

it('tells a teammate no VPN or virtual address, not even as where a public one came from', () => {
  const sdp = [
    'v=0',
    'c=IN IP4 10.8.0.2',
    'a=candidate:1 1 udp 2122 192.168.1.5 5000 typ host generation 0',
    'a=candidate:2 1 udp 2122 10.8.0.2 5001 typ host generation 0',
    'a=candidate:3 1 udp 2122 100.101.2.3 5002 typ host generation 0',
    'a=candidate:4 1 udp 2122 fd7a:115c:a1e0::9 5003 typ host generation 0',
    'a=candidate:5 1 udp 1686 203.0.113.7 6000 typ srflx raddr 192.168.1.5 rport 5000 generation 0',
    'a=candidate:6 1 udp 1686 198.51.100.9 6001 typ srflx raddr 10.8.0.2 rport 5001 generation 0',
    'a=candidate:7 1 udp 1686 100.70.1.1 6002 typ srflx raddr 192.168.1.5 rport 5000 generation 0',
    'a=end-of-candidates',
    ''
  ].join('\r\n')
  expect(
    withoutVirtualCandidates(sdp, new Set(['192.168.1.5', '100.101.2.3'])).split('\r\n')
  ).toEqual([
    'v=0',
    'c=IN IP4 0.0.0.0',
    'a=candidate:1 1 udp 2122 192.168.1.5 5000 typ host generation 0',
    'a=candidate:5 1 udp 1686 203.0.113.7 6000 typ srflx raddr 0.0.0.0 rport 9 generation 0',
    'a=candidate:7 1 udp 1686 100.70.1.1 6002 typ srflx raddr 0.0.0.0 rport 9 generation 0',
    'a=end-of-candidates',
    ''
  ])
})
