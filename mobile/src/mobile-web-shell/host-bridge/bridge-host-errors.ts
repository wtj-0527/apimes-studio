import * as z from 'zod'
import type { PhoneOpenFault } from '../../diagnostics/document-open-fault'
import type { BridgeRefusal } from '../bridge/protocol/bridge-caps'

// Use delivery-unknown: the desktop may already have executed an in-flight request before bridge disposal.
export class BridgeHostDisposedError extends Error {
  readonly code = 'bridge_host_disposed'

  constructor() {
    super('the page bridge was torn down before this request answered')
    this.name = 'BridgeHostDisposedError'
  }
}

// Refuse only the newcomer at init-advertised caps; preserve the operation it collided with.
export class BridgeCapExceededError extends Error {
  readonly code = 'bridge_cap_exceeded'

  constructor(message: string) {
    super(message)
    this.name = 'BridgeCapExceededError'
  }
}

// Refuse before sending an unreadable reply so the page receives a named failure.
export class BridgeReplyUndeliverableError extends Error {
  readonly code: BridgeRefusal

  constructor(refusal: BridgeRefusal) {
    super(`the reply could not be delivered to the page (${refusal})`)
    this.name = 'BridgeReplyUndeliverableError'
    this.code = refusal
  }
}

// Keep native refusal codes distinct from desktop forbidden; a leaked native request reaching the desktop must not look like an ordinary grant refusal.
export const BRIDGE_NATIVE_REFUSAL_CODES = [
  'native_verb_unknown',
  'native_verb_ungranted',
  'native_verb_params',
  'native_verb_result',
  // Retain this retired result refusal for older shells, even though no current verb raises it.
  'native_verb_out_of_scope',
  'native_verb_failed',
  // Use one code for never-minted, released and expired handles; their history may belong to another page.
  'native_media_handle_unknown',
  'native_media_range',
  'native_media_handle_cap',
  // Keep oversized picks distinct from unreadable items so the page can offer the appropriate recovery.
  'native_media_too_large',
  // Retain permission denial for future sources; current expo-image-picker 55.0.24 library/Files pickers require no permission.
  'native_media_permission_denied',
  'native_verb_not_a_stream',
  // A missing capture means dictation ended, whether never started, stopped or disposed with its page.
  'native_audio_not_capturing',
  // Android only: no installed app handles application/pdf, so retrying cannot help.
  'native_pdf_no_viewer',
  // As native_pdf_no_viewer, for an Office file.
  'native_document_no_viewer',
  // The workspace's host predates mobile file downloads (files.stat/readChunk).
  'native_pdf_host_outdated',
  // As native_pdf_host_outdated, for a file being shared.
  'native_file_host_outdated',
  // The user refused Orca adding to their photo library; only Settings can undo that.
  'native_image_permission_denied',
  // The user backed out of a system picker (Android's save folder); not a failure to report.
  'native_save_cancelled',
  // Android 9 and older: the user refused storage access, so nothing can save to Download/APIMes.
  'native_save_permission_denied',
  // No installed app opens the saved file's type; the file stays where it was saved.
  'native_open_no_app',
  // Open asked for a file this shell has not saved (another phone session, or an older page).
  'native_file_not_saved',
  'native_file_missing',
  'native_file_denied',
  'native_file_unavailable',
  // Why a document's download stopped: no connection, no answer in time, or a full phone.
  'native_file_offline',
  'native_file_timeout',
  'native_file_no_space',
  // The phone could not store the bytes for another reason.
  'native_file_write_failed',
  // The document arrived, but the phone would not start an app on it.
  'native_viewer_failed',
  // The phone's page was covered, or the app left the front, before the document opened.
  'native_open_interrupted',
  // Android's in-app PDF viewer: the file needs a password, or is broken.
  'native_pdf_encrypted',
  'native_pdf_damaged'
] as const

export type BridgeNativeRefusalCode = (typeof BRIDGE_NATIVE_REFUSAL_CODES)[number]

// Native codes are the contract; messages are not. Keep them distinct from desktop forbidden so leaked forwarding cannot masquerade as a scope refusal.
export class BridgeNativeVerbRefusedError extends Error {
  readonly code: BridgeNativeRefusalCode

  constructor(
    code: BridgeNativeRefusalCode,
    message: string,
    /** Where a document's open stopped; crosses to the page beside the code. */
    readonly fault?: PhoneOpenFault
  ) {
    super(message)
    this.name = 'BridgeNativeVerbRefusedError'
    this.code = code
  }
}

// Validate arbitrary thrown values before exposing a recognized handler code.
const shellRefusalSchema = z.object({ code: z.enum(BRIDGE_NATIVE_REFUSAL_CODES) })

export function readShellRefusalCode(error: unknown): BridgeNativeRefusalCode | null {
  const read = shellRefusalSchema.safeParse(error)
  return read.success ? read.data.code : null
}
