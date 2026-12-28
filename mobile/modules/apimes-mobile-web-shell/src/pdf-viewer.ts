import { requireNativeModule, requireNativeViewManager } from 'expo-modules-core'
import type { ComponentType } from 'react'
import type { NativeSyntheticEvent, ViewProps } from 'react-native'

type PdfPagesViewProps = ViewProps & {
  /** A content:// URI in the PDF viewer's cache folder; fixed for the view's life. */
  uri: string
  /** Drawn where a single page could not be. */
  failedLabel: string
  /** Kept clear under the last page. */
  bottomInset: number
  onPageChange: (event: NativeSyntheticEvent<{ page: number; count: number }>) => void
  /** `type` is the exception's class name; `fatal` when no page could be shown. */
  onRenderFailure: (event: NativeSyntheticEvent<{ type: string; fatal: boolean }>) => void
}

let view: ComponentType<PdfPagesViewProps> | undefined

/** Android only: the PDF's pages, with scrolling and zoom. Looked up on use, as iOS has no such view. */
export function pdfPagesView(): ComponentType<PdfPagesViewProps> {
  view ??= requireNativeViewManager<PdfPagesViewProps>('ApimesPdfViewer')
  return view
}

/** Android only. Rejects with native_pdf_encrypted or native_pdf_damaged for a file the viewer could not show. */
export function inspectPdf(uri: string): Promise<void> {
  return requireNativeModule<{ inspectPdf: (uri: string) => Promise<void> }>(
    'ApimesPdfViewer'
  ).inspectPdf(uri)
}
