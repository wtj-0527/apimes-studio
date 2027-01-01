import { downloadTapDiagnostic } from './download-tap'
import {
  connectionDiagnosticCodes,
  type ConnectionLogEntry
} from './connection/connection-log-types'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as z from 'zod'
import { installedAppLabelSchema } from './document-open-fault'
import type { P2pDiagnosticsRecord } from './p2p/p2p-diagnostics-records'
import { p2pTestLines } from './p2p/p2p-test-report'
import { peerAttemptDetail } from './p2p/peer-attempt-log'
import { documentOpenFaultLines } from './document-open-fault-log'
import { appKey } from '../storage/app-storage-names'

const key = appKey('transfer-failures-v1')
const stage = z.enum([
  'prepare',
  'offline',
  'idle',
  'dial',
  'open',
  'hello',
  'authenticated',
  'director',
  'install',
  'endpoints',
  'save',
  'waiting',
  'read',
  'write',
  'missing',
  'denied',
  'unavailable',
  'unrecorded',
  'no_handler',
  'record_write',
  'record_read',
  'resume',
  'launch'
])
const route = z.enum(['direct', 'lan', 'tailscale', 'relay', 'p2p', 'unknown'])
const typeName = /^[A-Za-z]\w{0,59}$/
const failure = z.object({
  at: z.number().int().nonnegative(),
  operation: z.enum(['pair', 'download', 'view']),
  reason: z.enum(['timeout', 'refused', 'offline', 'storage', 'interrupted', 'failed']),
  steps: z.array(z.tuple([stage, route, z.number().int().nonnegative()])).max(12),
  cause: z.string().regex(typeName).optional(),
  code: z.string().regex(typeName).optional()
})
let writes = Promise.resolve()
async function read() {
  const raw = await AsyncStorage.getItem(key)
  if (!raw || raw.length > 8192) {
    return []
  }
  return z.array(failure).max(12).parse(JSON.parse(raw))
}
export function traceTransfer(operation: z.infer<typeof failure>['operation']) {
  const steps: z.infer<typeof failure>['steps'] = []
  let start = Date.now()
  function finish() {
    const last = steps.at(-1)
    if (last) {
      last[2] = Math.max(0, Date.now() - start)
    }
  }
  return {
    stage(name: z.infer<typeof stage>, path: z.infer<typeof route> = 'unknown') {
      finish()
      start = Date.now()
      steps.push([name, path, 0])
      if (steps.length > 12) {
        steps.shift()
      }
    },
    fail(reason: z.infer<typeof failure>['reason'], cause?: string, code?: string) {
      finish()
      const entry = failure.safeParse({ at: Date.now(), operation, reason, steps, cause, code })
      if (!entry.success) {
        return
      }
      writes = writes
        .then(async () => {
          const entries = await read().catch((): z.infer<typeof failure>[] => [])
          entries.unshift(entry.data)
          entries.splice(12)
          while (JSON.stringify(entries).length > 8192) {
            entries.pop()
          }
          await AsyncStorage.setItem(key, JSON.stringify(entries))
        })
        .catch(() => {})
    }
  }
}

const launchError = z.object({ code: z.string().optional(), message: z.string().optional() })

/** The exception type behind a refused app launch, else its code; never the message, which can name files. */
export function launchFailureType(error: unknown): string | undefined {
  const read = launchError.safeParse(error)
  if (!read.success) {
    return undefined
  }
  const type = /Viewer launch failed \((\w+)\)/.exec(read.data.message ?? '')?.[1] ?? read.data.code
  return type && typeName.test(type) ? type : undefined
}

export async function appendTransferFailures(report: string) {
  await writes
  const entries = await read().catch((): z.infer<typeof failure>[] => [])
  const opens = await documentOpenFaultLines()
  const shown = opens.length ? [report, '', 'Documents that did not open (ms)', ...opens] : [report]
  const tap = downloadTapDiagnostic()
  if (tap) {
    shown.push(tap)
  }
  if (!entries.length) {
    return shown.join('\n')
  }
  const rows = entries.map((e) =>
    [
      e.at,
      e.operation,
      e.reason,
      ...e.steps.map((step) => step.join('/')),
      e.cause ?? '',
      e.code ?? ''
    ]
      .filter((part) => part !== '')
      .join(' ')
      .trim()
  )
  return [...shown, '', 'Recent failures (ms)', ...rows].join('\n')
}

// Written by the Android module (folderLogLine); anything else in it stays out of the report.
const folderOpen =
  /^\d{13} (chat|files|notification) (default|custom) sdk\d{2,3} [a-z0-9]{1,20}( fm\d{1,19})? (vivo_folder|directory|documents_ui):(started|failed|none)(,(directory|documents_ui):(started|failed|none))? (left|stayed|unknown)$/
const eventCode = z.enum(connectionDiagnosticCodes)
export function clipboardReport(args: {
  entries: readonly ConnectionLogEntry[]
  state: string
  reconnectAttempts: number
  activePath?: string
  pendingPath?: string | null
  appVersion?: string
  folderOpens?: readonly string[]
  p2pTests?: readonly P2pDiagnosticsRecord[]
}) {
  const lines = ['APIMes Mobile connection diagnostics']
  if (
    args.appVersion &&
    (/^\d+\.\d+\.\d+$/.test(args.appVersion) ||
      installedAppLabelSchema.safeParse(args.appVersion).success)
  ) {
    lines.push(`App ${args.appVersion}`)
  }
  const state = z
    .enum(['connecting', 'handshaking', 'connected', 'disconnected', 'reconnecting', 'auth-failed'])
    .optional()
    .safeParse(args.state)
  lines.push('State / retries / active / pending')
  lines.push(
    [
      state.success ? state.data : 'unknown',
      Number(args.reconnectAttempts),
      route.catch('unknown').parse(args.activePath),
      route.catch('unknown').parse(args.pendingPath)
    ].join(' ')
  )
  for (const entry of args.entries.slice(-200)) {
    const code = eventCode.safeParse(entry.code)
    if (code.success && Number.isSafeInteger(entry.ts)) {
      lines.push(
        [
          entry.ts,
          code.data,
          route.catch('unknown').parse(entry.path),
          Number.isInteger(entry.relayCloseCode) ? entry.relayCloseCode : '',
          code.data.startsWith('p2p-') ? peerAttemptDetail(entry.detail) : ''
        ]
          .filter((part) => part !== '')
          .join(' ')
          .trim()
      )
    }
  }
  const p2pTests = p2pTestLines(args.p2pTests ?? [])
  if (p2pTests.length) {
    lines.push('', 'P2P tests (public address counts)', ...p2pTests)
  }
  const folderOpens = args.folderOpens?.filter((line) => folderOpen.test(line)).slice(0, 12)
  if (folderOpens?.length) {
    lines.push('', 'Open folder taps', ...folderOpens)
  }
  return appendTransferFailures(lines.join('\n'))
}

export function traceSavedFile(
  stageName:
    | 'missing'
    | 'denied'
    | 'unavailable'
    | 'unrecorded'
    | 'no_handler'
    | 'record_write'
    | 'record_read'
    | 'launch',
  cause?: string
) {
  const trace = traceTransfer('download')
  trace.stage(stageName)
  trace.fail(stageName === 'launch' ? 'refused' : 'storage', cause)
}
