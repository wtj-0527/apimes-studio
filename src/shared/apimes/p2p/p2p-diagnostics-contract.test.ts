import { describe, expect, it } from 'vitest'
import { classifyNatMapping, sdpCandidateLines } from './p2p-diagnostics-contract'

const sdp = (lines: string[]) => ['v=0', ...lines.map((l) => `a=${l}`), ''].join('\r\n')

describe('classifyNatMapping', () => {
  it('tells endpoint-independent from per-destination mapping by srflx count per local socket', () => {
    const host = 'candidate:1 1 udp 2122260223 abc.local 50000 typ host generation 0'
    const srflxA = 'candidate:2 1 udp 1686052607 203.0.113.7 61000 typ srflx raddr 0.0.0.0 rport 0'
    const srflxB = 'candidate:3 1 udp 1686052607 203.0.113.7 61042 typ srflx raddr 0.0.0.0 rport 0'
    const tcp = 'candidate:4 1 tcp 1518280447 abc.local 9 typ host tcptype active'
    expect(classifyNatMapping(sdpCandidateLines(sdp([host, srflxA, tcp]))).mapping).toBe(
      'endpoint-independent'
    )
    expect(classifyNatMapping(sdpCandidateLines(sdp([host, srflxA, srflxB]))).mapping).toBe(
      'endpoint-dependent'
    )
    expect(classifyNatMapping(sdpCandidateLines(sdp([host]))).mapping).toBe('no-stun-response')
    const v6 = 'candidate:5 1 udp 2122262783 2001:db8::1 50002 typ srflx raddr :: rport 0'
    expect(classifyNatMapping(sdpCandidateLines(sdp([host, v6]))).counts.srflxV6).toBe(1)
  })
})
