import type * as React from 'react'
import type { UpdateDownload } from './update-status-types'
import { remainingMinutes, downloadText } from './update-download'

export function createUpdateDownloadHook({
  useState,
  useEffect,
  useRef
}: Pick<typeof React, 'useState' | 'useEffect' | 'useRef'>) {
  return function useUpdateDownload(
    download: UpdateDownload,
    locale: string,
    t: Parameters<typeof downloadText>[3]
  ) {
    const { transferred, total } = download
    const [stalled, setStalled] = useState<number>()
    const [minutes, setMinutes] = useState(() => remainingMinutes(download))
    const last = useRef<number | null>(null)
    const measured = download.bytesPerSecond != null
    useEffect(() => {
      if (transferred == null || !measured || (total && transferred >= total)) {
        return
      }
      // A silent connection has no progress event. Keep the timeout local to each display.
      const timer = setTimeout(() => setStalled(transferred), 4000)
      return () => clearTimeout(timer)
    }, [transferred, total, measured])
    const estimate = remainingMinutes(download)
    useEffect(() => {
      if (minutes === estimate) {
        return
      }
      last.current ??= Date.now()
      const timer = setTimeout(
        () => {
          setMinutes(estimate)
          last.current = Date.now()
        },
        Math.max(0, 1000 - (Date.now() - last.current))
      )
      return () => clearTimeout(timer)
    }, [estimate, minutes])
    return downloadText(
      measured && stalled != null && stalled === transferred
        ? { ...download, bytesPerSecond: 0 }
        : download,
      estimate === null ? null : minutes,
      locale,
      t
    )
  }
}
