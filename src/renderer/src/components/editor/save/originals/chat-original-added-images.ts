import type { AppState } from '@/store/types'
import { basename } from '@/lib/path'
import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'
import type {
  ImportedFileVersion,
  ImportItemResult
} from '#shared/file-import/filesystem-import-result'
import { imagesOfDocument } from './chat-original-image-links'

type OriginalsState = Pick<AppState, 'openFiles' | 'editorDrafts'> & {
  editorBufferKept: Readonly<Record<string, { draft: string | undefined }>>
}

type AddedImage = { path: string; version: ImportedFileVersion }

/** Images this window's edits put beside each open chat original, which go once its tab does. */
const addedImages = new Map<string, { images: AddedImage[]; dirty: boolean }>()

/** Only an image whose import proves which file it made is ever removed. */
export function noteChatOriginalImage(
  originalPath: string,
  imported: Extract<ImportItemResult, { status: 'imported' }>
): void {
  const { destPath: path, version } = imported
  if (!version || !isCommittedAgentSessionAttachmentPath(originalPath)) {
    return
  }
  const added = addedImages.get(originalPath) ?? { images: [], dirty: false }
  added.images.push({ path, version })
  addedImages.set(originalPath, added)
}

/** Removes the added images of originals no tab here shows any more; a saved copy has its own. */
export function removeUnusedChatOriginalImages(state: OriginalsState): void {
  for (const [originalPath, added] of addedImages) {
    const tabs = state.openFiles.filter((file) => file.filePath === originalPath)
    if (tabs.length > 0) {
      added.dirty = tabs.some((file) => file.isDirty)
      continue
    }
    // Text a closing notice still offers back needs its images.
    const drafts = [
      ...Object.values(state.editorDrafts),
      ...Object.values(state.editorBufferKept).map(({ draft }) => draft)
    ]
    if (drafts.some((draft) => draft && mentionsAny(draft, originalPath, added.images))) {
      added.dirty = false
      continue
    }
    addedImages.delete(originalPath)
    // Why: a tab that left with unsaved text may be showing it in another window.
    if (!added.dirty) {
      window.api.fs
        .removeChatOriginalImages({ images: added.images })
        .catch((error: unknown) => console.warn('[editor] unused image cleanup failed', error))
    }
  }
}

function mentionsAny(draft: string, originalPath: string, images: readonly AddedImage[]): boolean {
  const shown = new Set(imagesOfDocument(draft, originalPath).beside)
  return images.some(({ path }) => {
    const name = basename(path)
    return shown.has(path) || draft.includes(name) || draft.includes(encodeURIComponent(name))
  })
}
