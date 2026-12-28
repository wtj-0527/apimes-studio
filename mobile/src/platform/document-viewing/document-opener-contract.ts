import type { DocumentOpenFault } from '../../diagnostics/document-open-fault'
import { applyApimesBrand } from '../../../../src/shared/branding/apimes-brand'

/** PDFs go through native.pdf.view; Office files through native.document.view, which only newer shells grant. */
export type DocumentKind = 'pdf' | 'office'

// cancel stops a download the user walked away from, so no viewer opens over the next screen.
export type DocumentOpener = {
  /** A workspace file, or a chat attachment in the host's attachment store. */
  open: (
    file: { worktreeId: string; relativePath: string } | { attachmentPath: string },
    /** In another app of the user's choice; only where `asksElsewhere`. */
    options?: { elsewhere: true }
  ) => Promise<void>
  cancel: () => void
  /** Whether the document is shown inside this app rather than handed to another. */
  showsInApp: () => Promise<boolean>
  /** The in-app viewer can also hand the document on; iPhone's own viewer has its share button instead. */
  asksElsewhere: boolean
  /** Settles when the in-app viewer closes, with whether the file is saved on the phone. */
  closed: () => Promise<boolean>
}

/** A failed open with what the page knows about where it stopped. */
export class DocumentOpenFailedError extends Error {
  constructor(
    message: string,
    readonly fault: DocumentOpenFault | null
  ) {
    super(message)
    this.name = 'DocumentOpenFailedError'
  }
}

// A refusal retrying cannot fix (no viewer app, outdated host), so the preview offers no Retry.
export class DocumentOpenRefusedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DocumentOpenRefusedError'
  }
}

/** The workspace's host is too old to hand the phone a file; the preview offers the update instead. */
export class DocumentHostOutdatedError extends DocumentOpenRefusedError {
  constructor() {
    super(applyApimesBrand('Update Orca where this workspace runs to open this file on mobile'))
    this.name = 'DocumentHostOutdatedError'
  }
}
