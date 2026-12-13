import { orcaIdPrefix } from '../../branding/apimes-machine-names'
export const APIMES_STUDIO_EDITOR_SAVE_DIRTY_FILES_EVENT = `${orcaIdPrefix()}editor-save-dirty-files`
export const APIMES_STUDIO_EDITOR_PREPARE_HOT_EXIT_EVENT = `${orcaIdPrefix()}editor-prepare-hot-exit`

export type EditorSaveDirtyFilesDetail = {
  claim: () => void
  resolve: () => void
  reject: (message: string) => void
}

export type EditorPrepareHotExitDetail = EditorSaveDirtyFilesDetail
