import { Extension } from '@tiptap/core'
import type { Editor } from '@tiptap/react'
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { composerRowFilePath, pastComposerRowFiles } from './native-chat-composer-file-row'
import { mountedEditorView } from './native-chat-mounted-editor-view'

const key = new PluginKey('nativeChatComposerFileRow')
// Editors whose message box shows the file row; the others keep their pills inline.
const rowEditors = new WeakSet<object>()

/** While files show in the row above the text, they sit at its end, the caret stays out of them,
 *  and a box holding only files still shows its placeholder, as an empty one does. */
export const NativeChatComposerFileRowPlugin = Extension.create({
  name: 'nativeChatComposerFileRow',
  addProseMirrorPlugins() {
    const { editor } = this
    return [
      new Plugin({
        key,
        // A caret that lands among the files at the end of a line goes back to where the text ends.
        appendTransaction: (transactions, _, state) => {
          if (
            !rowEditors.has(editor) ||
            !transactions.some((tr) => tr.selectionSet || tr.docChanged) ||
            !state.selection.empty
          ) {
            return null
          }
          const at = state.selection.from
          const isRowFile = (node: ProseMirrorNode) => composerRowFilePath(node) !== null
          const start = pastComposerRowFiles(state.doc, at, 'before', isRowFile)
          const end = pastComposerRowFiles(state.doc, at, 'after', isRowFile)
          return start !== at && end === state.doc.resolve(at).end()
            ? state.tr.setSelection(TextSelection.create(state.doc, start))
            : null
        },
        props: {
          decorations: (state) => {
            if (!rowEditors.has(editor)) {
              return null
            }
            const attributes = editor.options.editorProps?.attributes
            const placeholder =
              typeof attributes === 'object' ? (attributes['data-placeholder-text'] ?? '') : ''
            return rowFileDecorations(state, placeholder)
          }
        }
      })
    ]
  }
})

function rowFileDecorations(state: EditorState, placeholder: string): DecorationSet | null {
  const decorations: Decoration[] = []
  let files = 0
  let words = false
  state.doc.forEach((paragraph) => {
    paragraph.forEach((child) => {
      if (composerRowFilePath(child)) {
        files += 1
        return
      }
      words ||= !child.isText || (child.text ?? '').trim() !== ''
    })
  })
  const only = state.doc.firstChild
  if (files > 0 && !words && state.doc.childCount === 1 && only) {
    decorations.push(
      Decoration.node(0, only.nodeSize, {
        class: 'is-editor-empty',
        'data-placeholder': placeholder
      })
    )
  }
  return decorations.length ? DecorationSet.create(state.doc, decorations) : null
}

export function isComposerFileRowEditor(editor: object): boolean {
  return rowEditors.has(editor)
}

/** Turns the row on for a message box that shows it, and redraws it. */
export function setComposerFileRowEnabled(editor: Editor, enabled: boolean): void {
  if (rowEditors.has(editor) === enabled) {
    return
  }
  if (enabled) {
    rowEditors.add(editor)
  } else {
    rowEditors.delete(editor)
  }
  const view = mountedEditorView(editor)
  view?.dispatch(view.state.tr.setMeta('preventUpdate', true))
}
