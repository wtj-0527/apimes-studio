import { createElement } from 'react'
import { toast } from 'sonner'
// upward-import-ok: the toast shows the same line as every download, and runtime/ raises it.
import { TransferLine } from '@/components/transfer-progress/TransferLine'
import { translate } from '@/i18n/i18n'
import { DOWNLOAD_PAINT_INTERVAL_MS } from '#shared/attachment-text/download-progress'

/** A file that arrives sooner never shows progress, only that it was saved. */
const SHOW_AFTER_MS = 500

/** A file's download as a toast, for places with no card of their own. `end` takes it away. */
export function createFileDownloadToast(
  name: string,
  now: () => number = () => performance.now()
): { progress: (bytes: number, total: number | undefined) => void; end: () => void } {
  const started = now()
  let painted = started + SHOW_AFTER_MS - DOWNLOAD_PAINT_INTERVAL_MS
  let id: string | number | undefined
  return {
    progress(bytes, total = 0) {
      const time = now()
      if (time - painted < DOWNLOAD_PAINT_INTERVAL_MS) {
        return
      }
      painted = time
      id = toast.loading(
        translate('browser.clientHosted.download.started', 'Downloading {{filename}}…', {
          filename: name
        }),
        { id, description: createElement(TransferLine, { bytes, total }) }
      )
    },
    end() {
      if (id !== undefined) {
        toast.dismiss(id)
      }
    }
  }
}
