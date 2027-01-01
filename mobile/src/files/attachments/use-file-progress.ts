import { useEffect, useState } from 'react'
import type {
  DownloadTarget,
  FileProgress,
  FileSharer
} from '../../platform/file-sharing/file-sharer-contract'

const POLL_MS = 500

/** What has arrived of the file the phone app is taking; without a target, of the one it shares. */
export function useFileProgress(
  sharer: FileSharer | null,
  active: boolean,
  target?: Extract<DownloadTarget, string>
): FileProgress | null {
  const [progress, setProgress] = useState<FileProgress | null>(null)
  useEffect(() => {
    if (!sharer || !active) {
      return
    }
    let timer: ReturnType<typeof setTimeout>
    let disposed = false
    const poll = async (): Promise<void> => {
      const sample = await sharer.progress(target).catch(() => undefined)
      if (!disposed) {
        const arriving = sample && sample.bytes > 0 && (sample.state ?? 'running') === 'running'
        setProgress(arriving ? sample : null)
        timer = setTimeout(() => void poll(), POLL_MS)
      }
    }
    timer = setTimeout(() => void poll(), POLL_MS)
    return () => {
      disposed = true
      clearTimeout(timer)
      setProgress(null)
    }
  }, [sharer, active, target])
  return progress
}
