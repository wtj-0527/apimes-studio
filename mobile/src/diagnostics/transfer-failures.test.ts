import { expect, it, vi } from 'vitest'
import {
  clipboardReport,
  launchFailureType,
  traceTransfer,
  appendTransferFailures
} from './transfer-failures'
const store = vi.hoisted(() => ({ raw: '' }))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async () => store.raw,
    setItem: async (_: string, value: string) => {
      store.raw = value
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
