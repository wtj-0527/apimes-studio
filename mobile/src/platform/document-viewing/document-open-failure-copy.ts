import type { NativeVerbReason } from '../../mobile-web-shell/bridge/native-capabilities/use-native-verbs'
import { translate } from '../../i18n/mobile-i18n'

export function documentOpenInterruptedCopy(): string {
  return translate(
    'files.documentPreview.interrupted',
    'Opening was interrupted. Keep APIMes in front, then retry.'
  )
}

/** Says why a document did not open; null leaves the viewer's generic copy. */
export function documentOpenFailureCopy(
  reason: NativeVerbReason | null,
  connected: boolean
): string | null {
  // Older shells answer native_verb_failed for everything, so only then does the connection explain it.
  const unexplained = reason === null || reason === 'native_verb_failed'
  if (reason === 'native_file_offline' || (unexplained && !connected)) {
    return translate(
      'files.documentPreview.offline',
      'The connection to your computer dropped before the file arrived. Reconnect, then retry.'
    )
  }
  if (reason === 'native_open_interrupted') {
    return documentOpenInterruptedCopy()
  }
  if (reason === 'native_file_timeout') {
    return translate(
      'files.documentPreview.timeout',
      'The download took too long. Check the network, then retry.'
    )
  }
  if (reason === 'native_file_no_space') {
    return translate(
      'files.documentPreview.noSpace',
      'This phone is out of space. Free some up, then retry.'
    )
  }
  if (reason === 'native_file_write_failed') {
    return translate(
      'files.documentPreview.writeFailed',
      'This phone couldn’t store the file. Restart the app, then retry.'
    )
  }
  if (reason === 'native_file_unavailable') {
    return translate(
      'files.documentPreview.unavailable',
      'The computer couldn’t read this file. It may have been removed or changed, or be too large.'
    )
  }
  if (reason === 'native_pdf_encrypted') {
    return translate(
      'files.pdfPreview.encrypted',
      'This PDF is password-protected, so it can’t be shown here.'
    )
  }
  if (reason === 'native_pdf_damaged') {
    return translate('files.pdfPreview.damaged', 'This PDF is damaged or incomplete.')
  }
  if (reason === 'native_viewer_failed') {
    return translate(
      'files.documentPreview.viewerFailed',
      'The file downloaded, but the phone couldn’t start an app to show it.'
    )
  }
  return null
}
