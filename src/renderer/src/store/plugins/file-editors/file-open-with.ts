import { useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { nativeChatAttachmentPreviewKind } from '#shared/native-chat/attachments/native-chat-attachment-preview-kind'
import { customEditorMayOpenByDefault } from '#shared/plugins/contributions/plugin-custom-editor-core-file-types'
import { matchPluginFile } from '#shared/plugins/contributions/plugin-file-match'
import {
  chosenFileOpenFormat,
  fileOpenChoice,
  fileOpenFormat,
  OPEN_WITH_BUILT_IN,
  OPEN_WITH_DEFAULT_APP,
  withFileOpenChoice
} from '#shared/plugins/contributions/plugin-file-open-choice'
import {
  ensurePluginPanelsLoaded,
  loadedPluginList,
  usePluginPanelsStore
} from '../catalog/plugin-contribution-catalog'
import { pluginFramesIsolated, usePluginFramesIsolated } from '../frames/plugin-frame-isolation'
import {
  collectActivePluginCustomEditors,
  customEditorsForFile,
  useCustomEditorViewStore,
  usePluginCustomEditors,
  type ActivePluginCustomEditor
} from './plugin-custom-editors'

const OFFICE_FILE = /\.(?:doc[xm]?|xls[xm]?|ppt[xm]?|ppsx|potx)$/i

export function isOfficeFile(filePath: string): boolean {
  return OFFICE_FILE.test(filePath)
}

export function hasBuiltInFileView(filePath: string): boolean {
  return (
    !isOfficeFile(filePath) &&
    !/\.apk$/i.test(filePath) &&
    nativeChatAttachmentPreviewKind(filePath) !== 'none'
  )
}

/** Pictures, PDFs and media: the app shows them itself, so a plugin takes over only when picked. */
function prefersBuiltInFileView(filePath: string): boolean {
  return hasBuiltInFileView(filePath) && nativeChatAttachmentPreviewKind(filePath) !== 'text'
}

/** What can open a file here, and what was remembered for its format while that still applies. */
export type FileOpenWith = {
  filePath: string
  editors: readonly ActivePluginCustomEditor[]
  builtIn: boolean
  /** An editor key, `source` or `system`. */
  choice: string | undefined
  /** Set when an enabled editor needs an isolated frame this window lacks. */
  frameUnavailable: ActivePluginCustomEditor | undefined
}

/** A read-only tab turns text editors off, so only bytes editors count there. */
function resolveFileOpenWith(
  filePath: string,
  all: readonly ActivePluginCustomEditor[],
  choices: Readonly<Record<string, string>> | undefined,
  isolatedFrames: boolean,
  readOnly: boolean
): FileOpenWith {
  const matching = customEditorsForFile(filePath, all, isolatedFrames).filter((editor) => {
    const match = matchPluginFile(filePath, editor)
    return (
      match !== null &&
      customEditorMayOpenByDefault(filePath, match) &&
      (!readOnly || editor.contentKind === 'bytes')
    )
  })
  const runs = (editor: ActivePluginCustomEditor): boolean =>
    isolatedFrames || editor.frame !== 'isolated'
  const editors = matching.filter(runs)
  const builtIn = hasBuiltInFileView(filePath)
  const remembered = fileOpenChoice(filePath, choices)
  const applies =
    remembered === OPEN_WITH_DEFAULT_APP ||
    (remembered === OPEN_WITH_BUILT_IN && builtIn) ||
    editors.some((editor) => editor.key === remembered)
  return {
    filePath,
    editors,
    builtIn,
    choice: applies ? remembered : undefined,
    frameUnavailable: matching.find((editor) => !runs(editor))
  }
}

/** What a click does: open with this, ask first, or `null` when no plugin takes the file. */
export function fileOpenTarget({
  filePath,
  editors,
  choice
}: FileOpenWith): { with: string } | 'ask' | null {
  if (choice !== undefined) {
    return { with: choice }
  }
  if (editors.length === 0) {
    return null
  }
  if (prefersBuiltInFileView(filePath)) {
    return { with: OPEN_WITH_BUILT_IN }
  }
  // An editor its plugin only offers is not opened unasked, even alone.
  return editors.length === 1 && editors[0].priority === 'default'
    ? { with: editors[0].key }
    : 'ask'
}

/** Nothing to choose between once no plugin opens the file, unless a choice still needs undoing. */
export function offersOpenWith({ editors, choice }: FileOpenWith): boolean {
  return editors.length > 0 || choice === OPEN_WITH_DEFAULT_APP
}

const currentChoices = () => useAppStore.getState().settings?.pluginFileOpenChoices

/** From the plugins already loaded; starts loading them when nothing has. */
export function currentFileOpenWith(filePath: string, readOnly: boolean): FileOpenWith {
  ensurePluginPanelsLoaded()
  const editors = collectActivePluginCustomEditors(usePluginPanelsStore.getState().plugins)
  return resolveFileOpenWith(filePath, editors, currentChoices(), pluginFramesIsolated(), readOnly)
}

/** Waits for the plugin list; rejects when it cannot be read. */
export async function loadFileOpenWith(filePath: string, readOnly: boolean): Promise<FileOpenWith> {
  await loadedPluginList()
  return currentFileOpenWith(filePath, readOnly)
}

export function useFileOpenWith(filePath: string, readOnly: boolean): FileOpenWith {
  const all = usePluginCustomEditors()
  const isolatedFrames = usePluginFramesIsolated()
  const choices = useAppStoreKey('settings', (settings) => settings?.pluginFileOpenChoices)
  return useMemo(
    () => resolveFileOpenWith(filePath, all, choices, isolatedFrames, readOnly),
    [filePath, all, choices, isolatedFrames, readOnly]
  )
}

/** Remembers the pick for this format on this computer, and shows it in tabs already open on the file. */
export async function rememberFileOpenChoice(
  { filePath, editors }: Pick<FileOpenWith, 'filePath' | 'editors'>,
  choice: string,
  /** Where the file opens when that is a copy of `filePath`. */
  openedPath = filePath
): Promise<void> {
  if (choice !== OPEN_WITH_DEFAULT_APP) {
    const { setChoice } = useCustomEditorViewStore.getState()
    for (const file of useAppStore.getState().openFiles) {
      if (file.mode === 'edit' && file.filePath === openedPath) {
        setChoice(file.id, choice)
      }
    }
  }
  const choices = currentChoices()
  // With its plugins off, a format is known only by the choice it already has.
  const held = editors.length === 0 ? chosenFileOpenFormat(filePath, choices ?? {}) : undefined
  const format = held ?? fileOpenFormat(filePath, editors)
  await appStoreActions.updateSettings({
    pluginFileOpenChoices: withFileOpenChoice(choices, filePath, format, choice)
  })
}
