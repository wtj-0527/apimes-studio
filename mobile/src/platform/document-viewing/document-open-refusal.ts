import { AttachmentOverSizeLimitError } from '../../../../src/shared/agent-session/agent-session-attachment-paged-read'
import type { PhoneOpenFault } from '../../diagnostics/document-open-fault'
import { launchFailureType, traceTransfer } from '../../diagnostics/transfer-failures'
import { MobileMediaTooLargeError } from '../../files/media/mobile-file-media-download'
import {
  BridgeNativeVerbRefusedError,
  readShellRefusalCode,
  type BridgeNativeRefusalCode
} from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import { PhoneWriteError } from '../host-file-handoff/native-host-file-handoff'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

export type DocumentOpenStep = Exclude<PhoneOpenFault['step'], 'write'>

const CONNECTION_LOST =
  /connection (changed|migration|closed|lost|interrupted|replaced|retry limit)|migration superseded|not connected|client (suspended|closed)|session (changed|closed|disconnected|still busy|liveness)|socket write failed|channel not ready/i

// Our own plain errors, named so their message need not leave the phone.
const CAUSES: readonly (readonly [RegExp, string])[] = [
  [/not focused/i, 'NotInFront'],
  [/not base64/i, 'BadBytes'],
  [/no known type/i, 'UnknownType'],
  [CONNECTION_LOST, 'ConnectionLost'],
  [/timed? ?out/i, 'Timeout'],
  [/unable to read/i, 'HostRefused'],
  [/host changed|changed (while|during)/i, 'Changed']
]

function causeName(error: unknown, code: BridgeNativeRefusalCode): string | undefined {
  const origin = error instanceof PhoneWriteError ? error.cause : error
  const type = launchFailureType(origin)
  if (type && type !== code) {
    return type
  }
  const text = String(origin)
  return (
    CAUSES.find(([pattern]) => pattern.test(text))?.[1] ??
    (origin instanceof Error && origin.name !== 'BridgeNativeVerbRefusedError'
      ? origin.name
      : undefined)
  )
}

const TRACE_REASONS: Partial<
  Record<BridgeNativeRefusalCode, Parameters<ReturnType<typeof traceTransfer>['fail']>[0]>
> = {
  native_file_offline: 'offline',
  native_file_timeout: 'timeout',
  native_file_no_space: 'storage',
  native_file_write_failed: 'storage',
  native_verb_failed: 'failed'
}

function refusalCode(
  error: unknown,
  step: DocumentOpenStep,
  client: RpcClient | null
): BridgeNativeRefusalCode {
  const named = readShellRefusalCode(error)
  if (named) {
    return named
  }
  if (step === 'launch') {
    return /not focused/.test(String(error)) ? 'native_open_interrupted' : 'native_viewer_failed'
  }
  if (error instanceof AttachmentOverSizeLimitError || error instanceof MobileMediaTooLargeError) {
    return 'native_media_too_large'
  }
  const text = String(error)
  if (/ENOSPC|disk write|no space/i.test(text)) {
    return 'native_file_no_space'
  }
  if (error instanceof PhoneWriteError) {
    return 'native_file_write_failed'
  }
  if (client?.getState() !== 'connected' || CONNECTION_LOST.test(text)) {
    return 'native_file_offline'
  }
  if (/timed? ?out/i.test(text)) {
    return 'native_file_timeout'
  }
  if (/cancelled|aborted|not focused/i.test(text)) {
    return 'native_open_interrupted'
  }
  return /unable to read|host changed|changed while|changed during/i.test(text)
    ? 'native_file_unavailable'
    : 'native_verb_failed'
}

/** Names why a document did not open, for the page to say and the copied diagnostics to list. */
export function documentOpenRefusal(
  error: unknown,
  step: DocumentOpenStep,
  client: RpcClient | null
): BridgeNativeVerbRefusedError {
  const code = refusalCode(error, step, client)
  const route = client?.getActivePath?.()
  const fault: PhoneOpenFault = {
    step: error instanceof PhoneWriteError ? 'write' : step,
    cause: causeName(error, code),
    route
  }
  // Leaving the page cancels the open; that is not a failure to report.
  if (!/cancelled|aborted/i.test(String(error))) {
    const trace = traceTransfer('view')
    trace.stage(fault.step, route)
    trace.fail(TRACE_REASONS[code] ?? 'refused', fault.cause, code)
  }
  return new BridgeNativeVerbRefusedError(
    code,
    error instanceof Error ? error.message : code,
    fault
  )
}
