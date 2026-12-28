import { useDocumentOpener } from '../../platform/document-viewing/document-opener'
import { usePdfShownInApp } from '../../platform/document-viewing/use-pdf-shown-in-app'
import { leaveDocumentOpenFailure, useDocumentOpen } from '../media/use-document-open'
import { markMobileBotFileSaved } from './mobile-bot-file-downloads'

/** Opens a card's PDF straight in the phone's in-app viewer; null where there is none, or for another file. */
export function usePdfCardOpen(path: string, openPreview: ((path: string) => void) | undefined) {
  const opener = useDocumentOpener('pdf')
  const inApp = usePdfShownInApp(openPreview ? opener : null)
  const { state, open, stop } = useDocumentOpen({
    kind: 'pdf',
    opener,
    file: { attachmentPath: path },
    onOpened: () => {
      // The viewer can save the file too, which the card then says.
      void opener?.closed().then(
        (saved) => saved && markMobileBotFileSaved(path),
        () => undefined
      )
    },
    onFailed: (failure) => {
      leaveDocumentOpenFailure(path, failure)
      openPreview?.(path)
    }
  })
  const opening = state.status === 'opening'
  return openPreview && inApp ? { opening, open: opening ? () => {} : open, cancel: stop } : null
}
