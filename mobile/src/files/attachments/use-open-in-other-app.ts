import { useCallback, useEffect, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { onPageAppInactive } from '../../mobile-web-shell/bridge/page-lifecycle/bridge-app-inactive'
import { useFileSharer } from '../../platform/file-sharing/file-sharer'
import { FileShareRefusedError } from '../../platform/file-sharing/file-sharer-contract'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import {
  cancelMobileBotFileDownload,
  startMobileBotFileDownload
} from './mobile-bot-file-downloads'
import { useSavedFileOpener } from './SavedFileActions'

/** Saves a chat file as its card does, then opens the saved copy: the way out when the phone's viewer fails. */
export function useOpenInOtherApp(path: string) {
  const t = useMobileTranslation()
  const sharer = useFileSharer()
  const { state, saved, note, clearNote } = useSavedFileOpener(path, sharer)
  const openWhenSaved = useRef(false)
  // The card may have failed earlier; only a save asked for here replaces the viewer's own reason.
  const [tried, setTried] = useState(false)
  // A page left or backgrounded must not have an app chooser open over whatever came next.
  const forget = useCallback(() => {
    openWhenSaved.current = false
  }, [])
  useFocusEffect(useCallback(() => forget, [forget]))
  useEffect(() => onPageAppInactive(forget), [forget])
  const status = state.status
  const open = saved?.open
  useEffect(() => {
    if (!openWhenSaved.current || status === 'running') {
      return
    }
    openWhenSaved.current = false
    if (status === 'done') {
      open?.()
    }
  }, [status, open])
  const failure =
    !tried || state.status !== 'failed'
      ? null
      : state.error instanceof FileShareRefusedError
        ? state.error.message
        : t(
            'chat.attachmentPreview.saveFailed',
            'File not saved. Check the connection, free space and the computer’s file limit, then retry from the start.'
          )
  return {
    progress:
      tried && state.status === 'running' ? (state.progress ?? { bytes: 0, total: 0 }) : null,
    problem: note ?? failure,
    cancel: () => cancelMobileBotFileDownload(path, sharer),
    // Once saved, the page's own row offers this.
    start:
      sharer && !saved
        ? () => {
            clearNote()
            openWhenSaved.current = true
            startMobileBotFileDownload(sharer, path)
            setTried(true)
          }
        : null
  }
}
