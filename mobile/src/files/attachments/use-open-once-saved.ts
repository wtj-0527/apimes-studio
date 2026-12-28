import { useCallback, useEffect, useRef } from 'react'
import { useFocusEffect } from 'expo-router'
import { onPageAppInactive } from '../../mobile-web-shell/bridge/page-lifecycle/bridge-app-inactive'
import type { MobileBotFileState } from './mobile-bot-file-downloads'

/** Returns what to call before a save that should end in the file being opened. */
export function useOpenOnceSaved(
  status: MobileBotFileState['status'] | 'cancelled',
  open: (() => void) | null | undefined
): () => void {
  const wanted = useRef(false)
  // A page left or backgrounded must not have an app chooser open over whatever came next.
  const forget = useCallback(() => {
    wanted.current = false
  }, [])
  useFocusEffect(useCallback(() => forget, [forget]))
  useEffect(() => onPageAppInactive(forget), [forget])
  useEffect(() => {
    if (!wanted.current || status === 'running' || (status === 'done' && open === undefined)) {
      return
    }
    wanted.current = false
    if (status === 'done') {
      open?.()
    }
  }, [status, open])
  return useCallback(() => {
    wanted.current = true
  }, [])
}
