import { useCallback } from 'react'
import { useAppScreenFocus, useAppScreenFocused } from '../navigation/use-app-screen-focus'
import { botLinkPublishGeneration, subscribeToPendingBotLink } from '../bots/links/pending-bot-link'

/** Whether Home is on screen; a bot still opening is dropped when it leaves or another link comes. */
export function useHomeFocus(cancelBot: () => void): boolean {
  useAppScreenFocus(
    useCallback(() => {
      let generation = botLinkPublishGeneration()
      const unsubscribe = subscribeToPendingBotLink(() => {
        const latest = botLinkPublishGeneration()
        if (latest !== generation) {
          generation = latest
          cancelBot()
        }
      })
      return () => {
        unsubscribe()
        cancelBot()
      }
    }, [cancelBot])
  )
  return useAppScreenFocused()
}
