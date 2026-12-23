import { Extension } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { isComposerRowFileAt, pastComposerRowFiles } from './native-chat-composer-file-row'

// A pill: an inline atom the user can select (a skill, file, image, agent or bot). Not a hard break.
function isPill(node: ProseMirrorNode | null | undefined): node is ProseMirrorNode {
  return Boolean(node?.isInline && node.isAtom && !node.isText && node.type.spec.selectable)
}

import { nativeChatPromptPillKey as handlePillKey } from '../../../../../../shared/native-chat/input/composer/dom/prompt-pill-keys'
export function nativeChatPromptPillKey(
  view: EditorView,
  key: Parameters<typeof handlePillKey>[1]
): boolean {
  return handlePillKey(view, key, (side) => {
    const past = pastRowFiles(view, side)
    return past === null ? null : keyPastRowFiles(view, key, past)
  })
}
function pastRowFiles(view: EditorView, side: 'before' | 'after'): number | null {
  const { selection, doc } = view.state
  if (!selection.empty) {
    return null
  }
  const past = pastComposerRowFiles(
    doc,
    selection.from,
    side,
    (node, position) => isPill(node) && isComposerRowFileAt(view, position)
  )
  return past === selection.from ? null : past
}

/** A key beside files nobody sees acts on what is visible past them, and never removes them: only a
 *  chip's remove button does. */
function keyPastRowFiles(
  view: EditorView,
  key: Parameters<typeof nativeChatPromptPillKey>[1],
  past: number
): boolean {
  const { doc } = view.state
  const $past = doc.resolve(past)
  const before = key === 'Backspace' || key === 'ArrowLeft'
  if (before ? past === $past.start() : past === $past.end()) {
    // Nothing visible past them on this line: cross to the next line as usual, or stay put.
    const last = before ? $past.index(0) === 0 : $past.index(0) === doc.childCount - 1
    if (last) {
      return true
    }
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, past)))
    return false
  }
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, past)))
  if (nativeChatPromptPillKey(view, key) || (key !== 'ArrowLeft' && key !== 'ArrowRight')) {
    // A visible pill past them was handled; a character is the default keymap's to delete.
    return key === 'ArrowLeft' || key === 'ArrowRight' || view.state.selection.from !== past
  }
  // The arrow also crosses the character past them, so one press moves the caret visibly.
  const pair = before
    ? doc.textBetween(Math.max(past - 2, $past.start()), past)
    : doc.textBetween(past, Math.min(past + 2, $past.end()))
  const width = pair.length === 2 && /[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(pair) ? 2 : 1
  const caret = before ? past - width : past + width
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, caret)).scrollIntoView())
  return true
}

export const NativeChatPromptPillKeys = Extension.create({
  name: 'nativeChatPromptPillKeys',
  // Ahead of the default keymap, whose Backspace and arrows would otherwise run first.
  priority: 1000,
  addKeyboardShortcuts() {
    const run = (key: Parameters<typeof nativeChatPromptPillKey>[1]) => () =>
      nativeChatPromptPillKey(this.editor.view, key)
    return {
      Backspace: run('Backspace'),
      Delete: run('Delete'),
      ArrowLeft: run('ArrowLeft'),
      ArrowRight: run('ArrowRight')
    }
  }
})
