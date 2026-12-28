import { useEffect, useState } from 'react'
import type { DocumentOpener } from './document-opener-contract'

// Kept once known, so a card scrolled into view doesn't change what a tap does.
let known = false

/** Whether PDFs open inside this app; false until the phone app says so, and on Android apps too old to. */
export function usePdfShownInApp(opener: DocumentOpener | null): boolean {
  const [inApp, setInApp] = useState(known)
  useEffect(() => {
    if (!opener) {
      return
    }
    let live = true
    void opener.showsInApp().then(
      (answer) => {
        known = answer
        if (live) {
          setInApp(answer)
        }
      },
      () => undefined
    )
    return () => {
      live = false
    }
  }, [opener])
  return opener !== null && inApp
}
