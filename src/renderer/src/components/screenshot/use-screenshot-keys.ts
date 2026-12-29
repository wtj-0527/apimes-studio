import { useEffect } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { useScreenshotEditor } from './use-screenshot-editor'

/** Esc, Enter, undo and redo, wherever focus is in the overlay. */
export function useScreenshotKeys(
  editor: Pick<
    ReturnType<typeof useScreenshotEditor>,
    'editing' | 'closeText' | 'finish' | 'undo' | 'redo'
  >,
  mac: boolean,
  onCancel: () => void
): void {
  const onKeyDown = useLatestHandler((event: KeyboardEvent) => {
    // An input method's own Enter and Esc pick or drop a candidate.
    if (event.isComposing || event.keyCode === 229) {
      return
    }
    const command = mac ? event.metaKey : event.ctrlKey
    if (event.key === 'Escape') {
      event.preventDefault()
      if (editor.editing) {
        editor.closeText()
      } else {
        onCancel()
      }
    } else if (editor.editing) {
      // Enter is a new line and undo is the text box's own.
    } else if (event.key === 'Enter') {
      // A button reached with Tab keeps its own Enter.
      if (!(event.target instanceof HTMLButtonElement)) {
        event.preventDefault()
        editor.finish()
      }
    } else if (command && !event.altKey && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      if (event.shiftKey) {
        editor.redo()
      } else {
        editor.undo()
      }
    }
  })
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onKeyDown])
}
