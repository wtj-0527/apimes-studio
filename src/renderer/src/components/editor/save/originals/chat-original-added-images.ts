import type { AppState } from '@/store/types'
import { basename } from '@/lib/path'
import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'
import { imagesBesideDocument } from './chat-original-image-links'

type OriginalsState = Pick<AppState, 'openFiles' | 'editorDrafts'> & {
  editorBufferKept: Readonly<Record<string, { draft: string | undefined }>>
}

type AddedImages = { images: Set<string>; dirty: boolean }

/** Images edits put beside each open chat original, which go once its tab does. */
const addedImages = new Map<string, AddedImages>()

export function noteChatOriginalImages(originalPath: string, images: Iterable<string>): void {
  if (!isCommittedAgentSessionAttachmentPath(originalPath)) {
    return
  }
  const added = addedImages.get(originalPath) ?? { images: new Set(), dirty: false }
  for (const image of images) {
    added.images.add(image)
  }
  addedImages.set(originalPath, added)
}

/** Removes the added images of originals no tab here shows any more; a saved copy has its own. */
export function removeUnusedChatOriginalImages(state: OriginalsState): void {
  for (const file of state.openFiles) {
    const draft = state.editorDrafts[file.id]
    // A draft restored after a restart names the images an earlier session added.
    if (
      draft !== undefined &&
      !addedImages.has(file.filePath) &&
      isCommittedAgentSessionAttachmentPath(file.filePath)
    ) {
      noteChatOriginalImages(file.filePath, imagesBesideDocument(draft, file.filePath))
    }
  }
  if (addedImages.size === 0) {
    return
  }
  const kept = Object.values(state.editorBufferKept)
  for (const [originalPath, added] of addedImages) {
    const tabs = state.openFiles.filter((file) => file.filePath === originalPath)
    if (tabs.length > 0) {
      added.dirty = tabs.some((file) => file.isDirty)
      continue
    }
    const { images } = added
    // Text a closing notice still offers back needs its images.
    if (kept.some(({ draft }) => draft !== undefined && mentionsAny(draft, images))) {
      added.dirty = false
      continue
    }
    addedImages.delete(originalPath)
    // Why: a tab that left with unsaved text may be showing it in another window.
    if (images.size > 0 && !added.dirty) {
      window.api.fs
        .removeChatOriginalImages({ originalPath, images: [...images] })
        .catch((error: unknown) => console.warn('[editor] unused image cleanup failed', error))
    }
  }
}

function mentionsAny(draft: string, images: ReadonlySet<string>): boolean {
  return [...images].some((image) => {
    const name = basename(image)
    return draft.includes(name) || draft.includes(encodeURIComponent(name))
  })
}
