import { createContext } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { isNativeChatPastedTextPath } from '../../../../../../shared/native-chat/attachments/native-chat-image-label'
import { nativeChatPastedTextId } from '../../../../store/native-chat/drafts/native-chat-pasted-text-reference'
import { FILE_REFERENCE_NODE } from '../../../../store/native-chat/drafts/native-chat-prompt-document-text'

/** True inside a message box that shows its attached files in a row above the text. */
export const NativeChatComposerFileRowContext = createContext(false)

/** Marks a file pill drawn in the row instead of the text, so the keys can step past it. */
export const COMPOSER_ROW_FILE_ATTRIBUTE = 'data-native-chat-row-file'

/** An attached file, not a paste: a paste's pill is the text it stands for and stays inline. */
export function composerRowFilePath(node: ProseMirrorNode): string | null {
  if (node.type.name !== FILE_REFERENCE_NODE) {
    return null
  }
  const path = String(node.attrs.path ?? '')
  return path &&
    !nativeChatPastedTextId(String(node.attrs.token)) &&
    !isNativeChatPastedTextPath(path)
    ? path
    : null
}

/** The draft's attached files in text order, once each. */
export function composerRowFiles(doc: ProseMirrorNode): string[] {
  const paths = new Set<string>()
  doc.descendants((node) => {
    const path = composerRowFilePath(node)
    if (path) {
      paths.add(path)
    }
    return !node.isAtom
  })
  return [...paths]
}

/** Every pill of the file, with a space beside it, as one undo step. */
export function removeComposerRowFile(editor: Editor, path: string): void {
  const { tr } = editor.state
  editor.state.doc.descendants((node, position) => {
    if (composerRowFilePath(node) === path) {
      let from = tr.mapping.map(position)
      let to = from + node.nodeSize
      if (tr.doc.textBetween(to, Math.min(to + 1, tr.doc.resolve(to).end())) === ' ') {
        to += 1
      } else if (
        tr.doc.textBetween(Math.max(from - 1, tr.doc.resolve(from).start()), from) === ' '
      ) {
        from -= 1
      }
      tr.delete(from, to)
    }
    return !node.isAtom
  })
  if (tr.docChanged) {
    editor.view.dispatch(tr)
  }
}

/** Where a run of row files ends, going `side` from `at`: the files and the single spaces that
 *  separate them from each other and from the text. The caret never rests inside one. */
export function pastComposerRowFiles(
  doc: ProseMirrorNode,
  from: number,
  side: 'before' | 'after',
  isRowFile: (node: ProseMirrorNode, position: number) => boolean
): number {
  let at = from
  const fileAt = (position: number, which: 'before' | 'after'): boolean => {
    const $position = doc.resolve(position)
    const node = which === 'before' ? $position.nodeBefore : $position.nodeAfter
    return (
      !!node &&
      !node.isText &&
      isRowFile(node, which === 'before' ? position - node.nodeSize : position)
    )
  }
  for (;;) {
    const $at = doc.resolve(at)
    const step = side === 'after' ? 1 : -1
    const node = side === 'after' ? $at.nodeAfter : $at.nodeBefore
    if (fileAt(at, side) && node) {
      at += step * node.nodeSize
      continue
    }
    const space =
      side === 'after'
        ? at < $at.end() && doc.textBetween(at, at + 1) === ' '
        : at > $at.start() && doc.textBetween(at - 1, at) === ' '
    if (space && (fileAt(at, side === 'after' ? 'before' : 'after') || fileAt(at + step, side))) {
      at += step
      continue
    }
    return at
  }
}

/** Whether the pill at `position` is drawn in the row, which the caret then steps past. */
export function isComposerRowFileAt(view: EditorView, position: number): boolean {
  const dom = view.nodeDOM(position)
  return (
    dom instanceof HTMLElement &&
    (dom.hasAttribute(COMPOSER_ROW_FILE_ATTRIBUTE) ||
      dom.querySelector(`[${COMPOSER_ROW_FILE_ATTRIBUTE}]`) !== null)
  )
}
