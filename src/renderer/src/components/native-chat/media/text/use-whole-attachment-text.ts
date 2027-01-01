import { useEffect, useState } from 'react'
import type { AttachmentTextSource } from '#shared/attachment-text/attachment-text-source'

type WholeText = {
  source: AttachmentTextSource
  /** Null when the whole text couldn't be read. */
  content: string | null
  error: string
}

/** A file's whole text once read, for views that can't draw it in parts; undefined until then. */
export function useWholeAttachmentText(
  source: AttachmentTextSource,
  wanted: boolean,
  isPage: boolean
): { content: string | null | undefined; error: string } {
  const [whole, setWhole] = useState<WholeText | null>(null)
  useEffect(() => {
    if (!wanted || source.blockCount === 1) {
      return
    }
    let live = true
    void source
      .copyText()
      .then((content) => {
        if (live && (isPage || !content.includes('\0'))) {
          setWhole({ source, content, error: '' })
        }
      })
      .catch((cause: unknown) => {
        if (live && isPage) {
          const error =
            cause instanceof Error ? cause.message : 'Unable to open attachment. Try again.'
          setWhole({ source, content: null, error })
        }
      })
    return () => {
      live = false
    }
  }, [wanted, isPage, source])
  if (!wanted) {
    return { content: undefined, error: '' }
  }
  if (source.blockCount === 1) {
    return { content: source.cachedBlock(0)?.join(''), error: '' }
  }
  return whole?.source === source ? whole : { content: undefined, error: '' }
}
