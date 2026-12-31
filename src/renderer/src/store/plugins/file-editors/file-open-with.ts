import { useMemo } from 'react'
import { customEditorMayOpenByDefault } from '#shared/plugins/contributions/plugin-custom-editor-core-file-types'
import { matchPluginFile } from '#shared/plugins/contributions/plugin-file-match'
import { OPEN_WITH_BUILT_IN } from '#shared/plugins/contributions/plugin-file-open-choice'
import {
  ensurePluginPanelsLoaded,
  loadedPluginList,
  usePluginPanelsStore
} from '../catalog/plugin-contribution-catalog'
import { pluginFramesIsolated, usePluginFramesIsolated } from '../frames/plugin-frame-isolation'
import { hasBuiltInFileView, opensAsText } from './built-in-file-view'
import {
  collectActivePluginCustomEditors,
  customEditorsForFile,
  usePluginCustomEditors,
  type ActivePluginCustomEditor
} from './plugin-custom-editors'

/** What can open a file here. */
export type FileOpenWith = {
  editors: readonly ActivePluginCustomEditor[]
  builtIn: boolean
  /** The built-in view is an editor, not only a preview. */
  builtInEdits: boolean
  /** Set when an enabled editor needs an isolated frame this window lacks. */
  frameUnavailable: ActivePluginCustomEditor | undefined
}

/** A read-only tab turns text editors off, so only bytes editors count there. */
function resolveFileOpenWith(
  filePath: string,
  all: readonly ActivePluginCustomEditor[],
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
  return {
    editors: matching.filter(runs),
    builtIn: hasBuiltInFileView(filePath),
    builtInEdits: !readOnly && opensAsText(filePath),
    frameUnavailable: matching.find((editor) => !runs(editor))
  }
}

/** What an open does: use the one plugin or the built-in view, ask between several plugins, or
 *  `null` when no plugin takes the file. */
export function fileOpenTarget({
  editors,
  builtIn
}: FileOpenWith): { editor: ActivePluginCustomEditor } | typeof OPEN_WITH_BUILT_IN | 'ask' | null {
  if (editors.length !== 1) {
    return editors.length === 0 ? null : 'ask'
  }
  // An editor its plugin only offers never takes a file the app can show.
  return editors[0].priority !== 'default' && builtIn ? OPEN_WITH_BUILT_IN : { editor: editors[0] }
}

/** The pick a tab needs to show `editor`; none when it would by default, so its own toggle stands. */
export function tabPickFor(editor: ActivePluginCustomEditor): string | undefined {
  return editor.priority === 'default' ? undefined : editor.key
}

/** Nothing to choose between when no plugin opens the file. */
export function offersOpenWith({ editors }: FileOpenWith): boolean {
  return editors.length > 0
}

/** From the plugins already loaded; starts loading them when nothing has. */
export function currentFileOpenWith(filePath: string, readOnly: boolean): FileOpenWith {
  ensurePluginPanelsLoaded()
  const editors = collectActivePluginCustomEditors(usePluginPanelsStore.getState().plugins)
  return resolveFileOpenWith(filePath, editors, pluginFramesIsolated(), readOnly)
}

/** Waits for the plugin list; rejects when it cannot be read. */
export async function loadFileOpenWith(filePath: string, readOnly: boolean): Promise<FileOpenWith> {
  await loadedPluginList()
  return currentFileOpenWith(filePath, readOnly)
}

/** Whether the plugin list is still on its way, so `currentFileOpenWith` may miss some. */
export function pluginListPending(): boolean {
  ensurePluginPanelsLoaded()
  return usePluginPanelsStore.getState().fetchStatus === 'loading'
}

export function useFileOpenWith(filePath: string, readOnly: boolean): FileOpenWith {
  const all = usePluginCustomEditors()
  const isolatedFrames = usePluginFramesIsolated()
  return useMemo(
    () => resolveFileOpenWith(filePath, all, isolatedFrames, readOnly),
    [filePath, all, isolatedFrames, readOnly]
  )
}
