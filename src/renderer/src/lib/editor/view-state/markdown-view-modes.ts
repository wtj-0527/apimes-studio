import type { MarkdownViewMode, OpenFile } from '@/store/slices/editor/types/open-file'
import { isCommittedAgentSessionAttachmentPath } from '#shared/agent-session/agent-session-attachments'
import { isHtmlFilePath } from '#shared/file-links/html-file-url'
import { isSvgFilePath } from '../../../../../shared/file-preview/svg-document'
import {
  normalizeMarkdownDefaultViewMode,
  type MarkdownDefaultViewMode
} from '../../../../../shared/editor/markdown/markdown-default-view-mode'

/** An HTML page sent in a chat, shown rendered in its own tab; any other HTML file previews in a browser tab. */
export const CHAT_HTML_VIEW_LANGUAGE = 'chat-html'

export type MarkdownPreviewTarget = Pick<OpenFile, 'mode' | 'diffSource'> & {
  language: string
}

const MARKDOWN_EDIT_VIEW_MODES = ['source', 'rich'] as const satisfies readonly MarkdownViewMode[]
const MARKDOWN_DIFF_VIEW_MODES = ['source', 'rich'] as const satisfies readonly MarkdownViewMode[]
const MERMAID_VIEW_MODES = ['source', 'rich'] as const satisfies readonly MarkdownViewMode[]
const SVG_VIEW_MODES = ['source', 'rich'] as const satisfies readonly MarkdownViewMode[]
const CSV_VIEW_MODES = ['source', 'rich'] as const satisfies readonly MarkdownViewMode[]
const NOTEBOOK_VIEW_MODES = ['source', 'rich'] as const satisfies readonly MarkdownViewMode[]
const CHAT_HTML_VIEW_MODES = ['source', 'rich'] as const satisfies readonly MarkdownViewMode[]
const NO_VIEW_MODES = [] as const satisfies readonly MarkdownViewMode[]

export function getMarkdownViewModes(target: MarkdownPreviewTarget): readonly MarkdownViewMode[] {
  if (target.language === 'markdown') {
    if (target.mode === 'edit') {
      return MARKDOWN_EDIT_VIEW_MODES
    }
    if (
      target.mode === 'diff' &&
      target.diffSource !== 'combined-all' &&
      target.diffSource !== 'combined-uncommitted' &&
      target.diffSource !== 'combined-branch' &&
      target.diffSource !== 'combined-commit'
    ) {
      return MARKDOWN_DIFF_VIEW_MODES
    }
  }

  if (target.language === 'mermaid' && target.mode === 'edit') {
    return MERMAID_VIEW_MODES
  }

  if (target.language === 'svg' && target.mode === 'edit') {
    return SVG_VIEW_MODES
  }

  if (target.language === CHAT_HTML_VIEW_LANGUAGE && target.mode === 'edit') {
    return CHAT_HTML_VIEW_MODES
  }

  if ((target.language === 'csv' || target.language === 'tsv') && target.mode === 'edit') {
    return CSV_VIEW_MODES
  }

  if (target.language === 'notebook' && target.mode === 'edit') {
    return NOTEBOOK_VIEW_MODES
  }

  return NO_VIEW_MODES
}

/** The language that picks a file's views; SVG and a chat's HTML keep their highlighting but gain a Preview. */
export function getEditorViewLanguage(filePath: string, language: string): string {
  if (isSvgFilePath(filePath)) {
    return 'svg'
  }
  return isHtmlFilePath(filePath) && isCommittedAgentSessionAttachmentPath(filePath)
    ? CHAT_HTML_VIEW_LANGUAGE
    : language
}

/** The view a tab shows before its own toggle is used; only Markdown edit tabs honor the user preference. */
export function getDefaultMarkdownViewMode(
  target: MarkdownPreviewTarget,
  markdownDefaultViewMode?: MarkdownDefaultViewMode
): MarkdownViewMode {
  if (target.language === 'markdown' && target.mode === 'diff') {
    return 'source'
  }
  // Why: Mermaid/SVG/CSV/notebook "rich" slots are viewers unrelated to how the user reads Markdown.
  if (target.language === 'markdown' && target.mode === 'edit') {
    return normalizeMarkdownDefaultViewMode(markdownDefaultViewMode)
  }
  const modes = getMarkdownViewModes(target)
  return modes.includes('rich') ? 'rich' : 'source'
}

/** Monaco shows a line, a notebook its cell; the other rich views know no lines. */
export function lineRevealNeedsSourceView(filePath: string, language: string): boolean {
  const viewLanguage = getEditorViewLanguage(filePath, language)
  return (
    viewLanguage !== 'notebook' &&
    getMarkdownViewModes({ language: viewLanguage, mode: 'edit' }).includes('rich')
  )
}
