import { editorBufferSiblingViewIds } from '@/store/slices/editor/buffers/editor-buffer-views'
import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  toEditorModelUriWith,
  type EditorModelUriFactory
} from '@/lib/editor/monaco/editor-model-uri-core'
import { getEditorModelOwnerKey } from '@/lib/editor/monaco/editor-model-owner'
import { detectLanguage } from '#shared/editor-language/editor-language-detect'
import {
  CHAT_HTML_VIEW_LANGUAGE,
  getDefaultMarkdownViewMode,
  getEditorViewLanguage,
  getMarkdownViewModes
} from '@/lib/editor/view-state/markdown-view-modes'

export function editorTabModelUri(
  state: AppState,
  file: OpenFile,
  Uri: EditorModelUriFactory
): string {
  return toEditorModelUriWith(Uri, file.filePath, getEditorModelOwnerKey(file, state))
}

/** Exclude rich, notebook, CSV and preview views that do not directly edit the shared model. */
export function isCodeViewTab(
  state: Pick<AppState, 'editorViewMode' | 'markdownViewMode' | 'settings'>,
  file: OpenFile
): boolean {
  // Changes uses a separate diff model.
  if (file.mode !== 'edit' || state.editorViewMode?.[file.id] === 'changes') {
    return false
  }
  const target = {
    language: getEditorViewLanguage(file.filePath, detectLanguage(file.filePath)),
    mode: file.mode
  }
  // Read-only tabs render raw Monaco source, except a chat's page, which keeps its preview.
  if (file.readOnly === true && target.language !== CHAT_HTML_VIEW_LANGUAGE) {
    return true
  }
  const views = getMarkdownViewModes(target)
  const stored = state.markdownViewMode?.[file.id]
  const view =
    stored !== undefined && views.includes(stored)
      ? stored
      : getDefaultMarkdownViewMode(target, state.settings?.markdownDefaultViewMode)
  return views.length === 0 || view === 'source'
}

export function editorModelSiblingTabs(state: AppState, file: OpenFile): OpenFile[] {
  const viewIds = new Set(editorBufferSiblingViewIds(state, file.id))
  viewIds.add(file.id)
  const views = state.openFiles.filter((tab) => viewIds.has(tab.id))
  return views.some((tab) => tab.id === file.id) ? views : [file, ...views]
}
