import { useEffect, useState } from 'react'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type { FileSharer } from '../../platform/file-sharing/file-sharer-contract'

// One answer per page, so the label settles once and every file shows the same one.
let support: Promise<boolean> | undefined
let known = true

function readSupport(sharer: FileSharer): Promise<boolean> {
  support ??= (sharer.opensFolders?.() ?? Promise.resolve(undefined)).then(
    (opens) => (known = opens !== false),
    () => true
  )
  return support
}

/** What the folder button does here: open the folder, or say where the file is. "Open folder" until told otherwise. */
export function useFolderActionLabel(sharer: FileSharer | null): string {
  const t = useMobileTranslation()
  const [opens, setOpens] = useState(known)
  useEffect(() => {
    if (!sharer?.opensFolders) {
      return
    }
    let live = true
    void readSupport(sharer).then((next) => live && setOpens(next))
    return () => {
      live = false
    }
  }, [sharer])
  return opens
    ? t('chat.botFile.openFolder', 'Open folder')
    : t('chat.botFile.viewLocation', 'Show location')
}
