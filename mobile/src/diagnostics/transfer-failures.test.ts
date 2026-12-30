import { expect, it, vi } from 'vitest'
import { recordDocumentOpenFault } from './document-open-fault-log'
import {
  clipboardReport,
  launchFailureType,
  traceTransfer,
  appendTransferFailures
} from './transfer-failures'
import type { P2pDiagnosticsRecord } from './p2p/p2p-diagnostics-records'
import { PeerAttemptLog } from './p2p/peer-attempt-log'
import type { ConnectionLogEntry } from './connection/connection-log-types'
import { markRpcDeliveryUnknown } from '../transport/rpc/rpc-delivery-ambiguity'
const store = vi.hoisted(() => ({ raw: '', opens: '' }))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => (key.includes('documentOpenFaults') ? store.opens : store.raw),
    setItem: async (key: string, value: string) => {
      if (key.includes('documentOpenFaults')) {
        store.opens = value
      } else {
        store.raw = value
      }
    }
  }
}))
it('bounds persistent failures and accepts only known diagnostic fields after restart', async () => {
  for (let i = 0; i < 16; i++) {
    const trace = traceTransfer(i % 2 ? 'download' : 'pair')
    for (let j = 0; j < 18; j++) {
      trace.stage('dial', 'relay')
    }
    trace.fail('timeout')
  }
  await appendTransferFailures('')
  expect(store.raw.length).toBeLessThanOrEqual(8192)
  const records = JSON.parse(store.raw)
  expect(records).toHaveLength(12)
  records[0].extra = 'untrusted'
  store.raw = JSON.stringify(records)
  vi.resetModules()
  const fresh = await import('./transfer-failures')
  const report = await fresh.appendTransferFailures('')
  expect(report).toContain('download timeout dial/relay/')
  expect(report).not.toContain('untrusted')
  records[0].steps[0][0] = 'untrusted'
  store.raw = JSON.stringify(records)
  expect(await fresh.appendTransferFailures('safe')).toBe('safe')
})

it('copies structured evidence without connection names, messages or details', async () => {
  const report = await clipboardReport({
    entries: [
      {
        id: 'private',
        ts: 12,
        level: 'warn',
        message: 'private',
        detail: 'private',
        code: 'connect-timeout',
        path: 'relay'
      }
    ],
    state: 'private',
    appVersion: 'private',
    folderOpens: [
      '1798300000000 chat default sdk35 oppo1 directory:none,documents_ui:started left',
      '1798300000000 notification custom sdk36 vivo documents_ui:none unknown',
      '1798300000000 files default sdk36 vivo fm500 vivo_folder:failed,documents_ui:started left',
      '1798300000000 chat default sdk35 vivo documents_ui:started left /storage/private.apk',
      'content://private'
    ],
    reconnectAttempts: 1
  })
  expect(report).toContain('12 connect-timeout relay')
  expect(report).toContain('chat default sdk35 oppo1 directory:none,documents_ui:started left')
  expect(report).toContain('sdk36 vivo fm500 vivo_folder:failed,documents_ui:started left')
  expect(report).toContain('notification custom sdk36 vivo documents_ui:none unknown')
  expect(report).not.toContain('private')
})

const PUBLIC_SDP =
  'a=candidate:1 1 udp 2122 a1b2.local 5000 typ host\r\na=candidate:2 1 udp 1686 203.0.113.7 6000 typ srflx raddr 0.0.0.0 rport 0\r\n'
const LOCAL_SDP = 'a=candidate:1 1 udp 2122 c3d4.local 5000 typ host\r\n'

async function reportOf(run: (attempt: PeerAttemptLog) => void) {
  const entries: ConnectionLogEntry[] = []
  const attempt = new PeerAttemptLog((entry) => entries.push(entry))
  run(attempt)
  attempt.failed(false)
  entries.push({ ...entries[1]!, detail: 'stage=checks phone=203.0.113.7 computer=local' })
  return clipboardReport({ entries, state: 'connected', reconnectAttempts: 0 })
}

it('copies why a P2P attempt stopped, without the addresses it tried', async () => {
  const report = await reportOf((attempt) => {
    attempt.offered(PUBLIC_SDP)
    attempt.answeredWith(LOCAL_SDP)
    attempt.applied()
    attempt.checked({ heard: true, answered: false })
    attempt.checked({ heard: false, answered: false })
  })
  expect(report).toMatch(/^\d+ p2p-started p2p$/m)
  expect(report).toContain(
    'p2p-failed p2p stage=checks phone=public computer=local reply=quick heard=yes answered=no cancelled=no'
  )
  expect(report).not.toMatch(/203\.0|\.local/)
})

it('tells apart P2P failures that need different fixes', async () => {
  const answered = (attempt: PeerAttemptLog) => {
    attempt.offered(PUBLIC_SDP)
    attempt.answeredWith(LOCAL_SDP)
  }
  // A page the system paused never says it took the answer: that is no evidence about the network.
  expect(await reportOf(answered)).toContain(
    'stage=apply phone=public computer=local reply=quick heard=unknown answered=unknown'
  )
  for (const [error, stage] of [
    [markRpcDeliveryUnknown(new Error('relay RPC timed out: x')), 'answer-timeout'],
    [markRpcDeliveryUnknown(new Error('Client closed')), 'answer-lost'],
    [new Error('Unknown method'), 'answer-error']
  ] as const) {
    const report = await reportOf((attempt) => {
      attempt.offered(PUBLIC_SDP)
      attempt.unanswered(error)
    })
    expect(report).toContain(`stage=${stage} phone=public computer=unknown reply=none`)
  }
  const busy = await reportOf((attempt) => {
    answered(attempt)
    attempt.applied()
    attempt.opened()
    attempt.signedIn()
  })
  expect(busy).toContain('stage=takeover')
})

it('copies what the failed preview showed, and drops a record that holds a file name', async () => {
  store.raw = ''
  const fault = {
    at: 1798300000000,
    code: 'native_verb_failed',
    step: 'read',
    cause: 'ZodError',
    route: 'lan',
    app: '0.0.7 (5)',
    desktop: '0.0.7-nightly.392',
    page: '1a2b3c4d'
  } as const
  await recordDocumentOpenFault(fault)
  expect(await appendTransferFailures('')).toContain(
    '1798300000000 · native_verb_failed · read/ZodError/lan · app 0.0.7 (5) · desktop 0.0.7-nightly.392 · page 1a2b3c4d'
  )
  store.opens = JSON.stringify([{ ...fault, code: '客户手册.pdf' }])
  expect(await appendTransferFailures('safe')).toBe('safe')
})

it('copies the type of a refused app launch without its message', async () => {
  store.raw = ''
  const refused = Object.assign(
    new Error(
      "Call to function 'presentPdf' has been rejected.\n→ Caused by: Viewer launch failed (SecurityException) content://private/private.pdf"
    ),
    { code: 'native_viewer_failed' }
  )
  const trace = traceTransfer('view')
  trace.stage('launch', 'lan')
  trace.fail('refused', launchFailureType(refused))
  const report = await appendTransferFailures('')
  expect(report).toMatch(/view refused launch\/lan\/\d+ SecurityException$/)
  expect(report).not.toContain('private')
  expect(launchFailureType(new Error('content://private'))).toBeUndefined()
})

it('copies NAT kinds and public address counts of the latest tests, never an address', async () => {
  const counts = { hostUdp: 1, srflxV4: 3, srflxV6: 1, hostV6: 0 }
  const test: P2pDiagnosticsRecord = {
    at: 7,
    trigger: 'manual',
    pairingKey: 'private-key',
    network: 'CELLULAR',
    phoneNat: { mapping: 'endpoint-dependent', counts },
    desktopNat: { mapping: 'endpoint-independent', counts: { ...counts, srflxV4: 1, srflxV6: 0 } },
    ok: false,
    failedAt: 'connect'
  }
  // Records come back from storage unchecked.
  const tampered = JSON.parse(
    JSON.stringify({ ...test, at: 8, network: '203.0.113.7', phoneNat: { mapping: '203.0.113.7' } })
  )
  const report = await clipboardReport({
    entries: [],
    state: 'connected',
    reconnectAttempts: 0,
    p2pTests: [test, tampered]
  })
  expect(report).toContain(
    '7 CELLULAR failed=connect phone=endpoint-dependent phone-ipv4=3 phone-ipv6=1 computer=endpoint-independent computer-ipv4=1 computer-ipv6=0'
  )
  expect(report).toContain('8 unknown failed=connect phone=unknown computer=')
  expect(report).not.toMatch(/203\.0|private/)
})
