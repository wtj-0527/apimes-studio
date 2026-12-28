import { useDocumentOpener } from '../../platform/document-viewing/document-opener'
import type { DocumentKind } from '../../platform/document-viewing/document-opener-contract'
import { useDocumentShownInApp } from '../../platform/document-viewing/use-document-shown-in-app'
import { leaveDocumentOpenFailure, useDocumentOpen } from '../media/use-document-open'
import { markMobileBotFileSaved } from './mobile-bot-file-downloads'

/** Opens a card's PDF or Office file without its preview page; null for another file or a phone app without viewers. */
export function useDocumentCardOpen(
  path: string,
  kind: DocumentKind | null,
  openPreview: ((path: string) => void) | undefined
) {
  const opener = useDocumentOpener(kind ?? 'pdf')
  const active = kind && openPreview ? opener : null
  const inApp = useDocumentShownInApp(kind ?? 'pdf', active)
  const { state, open, stop } = useDocumentOpen({
    kind: kind ?? 'pdf',
    opener,
    file: { attachmentPath: path },
    onOpened: () => {
      // The viewer can save the file too, which the card then says.
      if (kind === 'pdf') {
        void opener?.closed().then(
          (saved) => saved && markMobileBotFileSaved(path),
          () => undefined
        )
      }
    },
    onFailed: (failure) => {
      leaveDocumentOpenFailure(path, failure)
      openPreview?.(path)
    }
  })
  const opening = state.status === 'opening'
  return active ? { inApp, opening, open: opening ? () => {} : open, cancel: stop } : null
}
