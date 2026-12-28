import { useEffect, useState } from 'react'
import type { DocumentKind, DocumentOpener } from './document-opener-contract'

// Kept once known, so a card scrolled into view doesn't change what a tap does.
const known: Partial<Record<DocumentKind, boolean>> = {}

/** Whether such documents open inside this app; false until the phone app says so, and on Android apps too old to. */
export function useDocumentShownInApp(kind: DocumentKind, opener: DocumentOpener | null): boolean {
  const [answers, setAnswers] = useState(known)
  useEffect(() => {
    if (!opener) {
      return
    }
    let live = true
    void opener.showsInApp().then(
      (answer) => {
        known[kind] = answer
        if (live) {
          setAnswers({ ...known })
        }
      },
      () => undefined
    )
    return () => {
      live = false
    }
  }, [kind, opener])
  return opener !== null && answers[kind] === true
}
