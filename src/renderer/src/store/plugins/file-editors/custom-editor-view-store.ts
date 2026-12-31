import { create } from 'zustand'

/** The view a user picked for an open file: an editor key, or `source`. */
export type CustomEditorViewChoice = string

type CustomEditorViewState = {
  choices: Record<string, CustomEditorViewChoice>
  setChoice: (fileId: string, choice: CustomEditorViewChoice) => void
  clearChoice: (fileId: string) => void
}

/** Why session-only: a pick names a plugin that may be gone next launch; defaults then apply. */
export const useCustomEditorViewStore = create<CustomEditorViewState>()((set) => ({
  choices: {},
  setChoice: (fileId, choice) =>
    set((state) => ({ choices: { ...state.choices, [fileId]: choice } })),
  clearChoice: (fileId) =>
    set((state) => {
      if (!Object.hasOwn(state.choices, fileId)) {
        return state
      }
      const { [fileId]: _cleared, ...choices } = state.choices
      return { choices }
    })
}))
