import { useAppStore } from '@/store/index'
import { subscribeAppStoreKeys } from '@/store/use-app-store-keys'
import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { flushPendingEditorBuffer } from '@/store/slices/editor/buffers/editor-pending-flush'
import { editorMoveOwnerFromContext } from '@/lib/editor/file-operations/open-editor-move-owner'
import { remapOpenEditorTabsForPathChange } from '@/lib/editor/file-operations/remap-open-editor-tabs-for-path-change'
import { saveEditedBotFile } from '@/components/native-chat/media/files/bot-file-download-store'
import {
  attachmentSaveChunks,
  saveNativeChatAttachment
} from '@/components/native-chat/media/files/native-chat-attachment-save'
import { isChatStoreFile, isChatStoreFileNow } from '@/lib/files/access/chat-store-file'
import { notifyEditorFileCacheStale } from '@/lib/editor/autosave/editor-autosave'
import { getWrittenContentDiskSignature } from '#shared/file-write/disk-baseline-signature'
import { imagesOfDocument, withCopiedImageNames } from './chat-original-image-links'
import { basename } from '@/lib/path'
import { contentRekeyOutcome } from '@/runtime/workspace-layout/intents/layout-owner-content-rekeys'
import {
  buildWorkspaceFileContextForFile,
  canClientOsOpenWorkspaceFile
} from '@/runtime/files/workspace-file-host-routing'
import { translate } from '@/i18n/i18n'
import { toast } from 'sonner'

/** The user backed out of choosing where the copy goes; their edits stay in the tab. */
export class EditorSaveCanceledError extends Error {
  constructor() {
    super('The save was canceled.')
    this.name = 'EditorSaveCanceledError'
  }
}

/** Learns early that a tab shows a chat's original under another name, so its first edit says so. */
export function askWhetherChatOriginal(
  file: Pick<OpenFile, 'worktreeId' | 'filePath' | 'runtimeEnvironmentId'>
): void {
  try {
    const context = buildWorkspaceFileContextForFile(
      file.worktreeId,
      '',
      file.filePath,
      file.runtimeEnvironmentId
    )
    if (canClientOsOpenWorkspaceFile(context)) {
      void isChatStoreFileNow(file, true)
    }
  } catch {
    // Its host isn't known yet; saving asks again.
  }
}

/** Whether to say this tab's edits are only a draft: autosave never writes a chat's original. */
export function hasUnsavedChatOriginalEdits(
  file: Pick<OpenFile, 'filePath' | 'mode' | 'isDirty' | 'readOnly' | 'runtimeEnvironmentId'>
): boolean {
  return file.mode === 'edit' && file.isDirty && !file.readOnly && isChatStoreFile(file)
}

/** Whether to say why this tab can't be edited: its chat's file is on another computer. */
export function isRemoteChatOriginal(
  file: Pick<OpenFile, 'filePath' | 'mode' | 'readOnly' | 'runtimeEnvironmentId'>
): boolean {
  return (
    file.mode === 'edit' &&
    file.readOnly === true &&
    Boolean(file.runtimeEnvironmentId?.trim()) &&
    isChatStoreFile(file)
  )
}

type RenamedImages = { names: Readonly<Record<string, string>>; content: string }
type SavedCopy = {
  path: string
  context: RuntimeFileOperationArgs
  /** The images beside the original that the saved text showed. */
  images: string[]
  /** Set when images got other names beside the copy, so its text differs from the tab's. */
  renamed?: RenamedImages
}
const copies = new Map<string, SavedCopy>()

/** Writes the edited content to a copy the user places, instead of to the chat's original. */
export async function saveChatOriginalCopy(
  file: OpenFile,
  context: RuntimeFileOperationArgs,
  content: Uint8Array | string
): Promise<void> {
  if (context.target.kind !== 'local' || context.connectionId) {
    throw new Error('A chat file on another computer cannot be saved from here.')
  }
  const text = typeof content === 'string' ? content : null
  const { beside: images, elsewhere } = imagesShownBy(file, text)
  let renamed: SavedCopy['renamed']
  let missing: string[] = []
  const path = await saveEditedBotFile(
    file.filePath,
    (names) => {
      missing = [...images.filter((image) => names[image] === undefined), ...elsewhere]
      if (typeof content !== 'string') {
        return content
      }
      const written = withCopiedImageNames(content, file.filePath, names)
      renamed = written === content ? undefined : { names, content: written }
      return new TextEncoder().encode(written)
    },
    images
  )
  if (path === null) {
    throw new EditorSaveCanceledError()
  }
  warnImagesNotCopied(missing)
  copies.set(file.id, { path, context, images, renamed })
}

/** Saves the tab's text as a file of the person's own; the tab stays on the chat's file. */
export async function saveChatFileAs(file: OpenFile, content: Uint8Array | string): Promise<void> {
  const { beside, elsewhere } = imagesShownBy(file, typeof content === 'string' ? content : null)
  // Its images are on the chat's computer, which only that computer can copy from.
  const images = file.runtimeEnvironmentId?.trim() ? [] : beside
  let missing: string[] = []
  const save = await saveNativeChatAttachment(
    basename(file.filePath),
    (names) => {
      missing = [...beside.filter((image) => names[image] === undefined), ...elsewhere]
      return attachmentSaveChunks(
        typeof content === 'string'
          ? new TextEncoder().encode(withCopiedImageNames(content, file.filePath, names))
          : content
      )
    },
    undefined,
    images
  )
  if (!save.canceled) {
    warnImagesNotCopied(missing)
  }
}

function imagesShownBy(
  file: OpenFile,
  text: string | null | undefined
): ReturnType<typeof imagesOfDocument> {
  return text && file.language === 'markdown'
    ? imagesOfDocument(text, file.filePath)
    : { beside: [], elsewhere: [] }
}

/** Images edits added since the saved text was read, which its copy doesn't have. */
function imagesAddedSince(file: OpenFile, saved: readonly string[], draft?: string): string[] {
  return imagesShownBy(file, draft).beside.filter((image) => !saved.includes(image))
}

function warnImagesNotCopied(images: readonly string[]): void {
  if (images.length > 0) {
    toast.warning(
      translate(
        'components.editor.chatOriginal.imagesNotCopied',
        'Some images weren’t saved with the copy: {{names}}',
        { names: images.map((image) => basename(image)).join(', ') }
      )
    )
  }
}

/** Points the tab at the copy its save made. Runs after the save settled, so nothing unsaved moves. */
export function showSavedChatCopy(getState: () => AppState, file: OpenFile): void {
  const copy = copies.get(file.id)
  if (!copy) {
    return
  }
  copies.delete(file.id)
  flushPendingEditorBuffer(getState(), file.id)
  // An image added while the copy was written is only beside the original, so the tab stays to save again.
  if (imagesAddedSince(file, copy.images, getState().editorDrafts[file.id]).length > 0) {
    getState().setLastKnownDiskSignature(file.id, file.lastKnownDiskSignature)
    return
  }
  const stopWaiting = file.language === 'markdown' ? fixImagesOnceMoved(file, copy) : undefined
  const moved = remapOpenEditorTabsForPathChange({
    fromPath: file.filePath,
    toPath: copy.path,
    worktreePath: copy.context.worktreePath ?? '',
    worktreeId: file.worktreeId,
    owner: editorMoveOwnerFromContext(copy.context, file.worktreeId)
  })
  if (!moved.ok) {
    stopWaiting?.()
    // Text typed while the copy was written is only in this tab, so it stays open to save again.
    flushPendingEditorBuffer(getState(), file.id)
    if (getState().openFiles.find((open) => open.id === file.id)?.isDirty) {
      return
    }
    // The copy replaced a file that already has a tab, which shows it.
    const existing = getState().openFiles.find((open) => open.filePath === copy.path)
    getState().closeFile(file.id)
    if (existing) {
      getState().setActiveFile(existing.id)
    }
  }
}

/** The tab moves with the text it had, once main answers; the copy names its images differently. */
function fixImagesOnceMoved(file: OpenFile, copy: SavedCopy): () => void {
  let before = useAppStore.getState().openFiles
  const stop = subscribeAppStoreKeys(['openFiles'], () => {
    const { openFiles } = useAppStore.getState()
    if (openFiles.some(({ id }) => id === file.id)) {
      before = openFiles
      return
    }
    stop()
    const known = new Set(before.map(({ id }) => id))
    const moved = openFiles.filter((tab) => tab.filePath === copy.path && !known.has(tab.id))
    // Why later: main's frame is still being applied here.
    queueMicrotask(() => {
      const added = moved.flatMap(({ id }) => {
        flushPendingEditorBuffer(useAppStore.getState(), id)
        return imagesAddedSince(file, copy.images, useAppStore.getState().editorDrafts[id])
      })
      const settle = (): void => {
        warnImagesNotCopied([...new Set(added)])
        if (copy.renamed) {
          for (const { id } of moved) {
            showRenamedImages(id, file.filePath, copy.renamed)
          }
        }
      }
      if (added.length === 0) {
        settle()
        return
      }
      void showOriginalAgain(file, copy, moved, before).then((shown) => shown || settle())
    })
  })
  return stop
}

/** Images added while main moved the tab are only beside the original, so it goes back to save again. */
async function showOriginalAgain(
  file: OpenFile,
  copy: SavedCopy,
  moved: readonly OpenFile[],
  before: readonly OpenFile[]
): Promise<boolean> {
  const rekeys = moved.flatMap((tab) => {
    const original = before.find(
      ({ filePath, mode, worktreeId }) =>
        filePath === file.filePath && mode === tab.mode && worktreeId === tab.worktreeId
    )
    return original
      ? [
          {
            oldFileId: tab.id,
            newFileId: original.id,
            oldFilePath: copy.path,
            newFilePath: file.filePath,
            newRelativePath: original.relativePath,
            newLanguage: original.language,
            newMarkdownPreviewSourceFileId: original.markdownPreviewSourceFileId
          }
        ]
      : []
  })
  const { rekeyOpenFilesForPathChange } = useAppStore.getState()
  if (rekeys.length !== moved.length || !rekeyOpenFilesForPathChange({ rekeys }).ok) {
    return false
  }
  if (!(await contentRekeyOutcome(rekeys.map(({ newFileId }) => newFileId)))) {
    return false
  }
  useAppStore.getState().setLastKnownDiskSignature(file.id, file.lastKnownDiskSignature)
  return true
}

function showRenamedImages(
  fileId: string,
  originalPath: string,
  { names, content }: RenamedImages
): void {
  const state = useAppStore.getState()
  const draft = state.editorDrafts[fileId]
  state.setLastKnownDiskSignature(fileId, getWrittenContentDiskSignature(content))
  if (draft === undefined) {
    notifyEditorFileCacheStale(fileId, content)
  } else {
    state.setEditorDraft(fileId, withCopiedImageNames(draft, originalPath, names))
  }
}

export function forgetSavedChatCopy(fileId: string): void {
  copies.delete(fileId)
}
