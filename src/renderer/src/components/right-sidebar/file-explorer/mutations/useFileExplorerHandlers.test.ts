// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { usePluginPanelsStore } from '@/store/plugins/catalog/plugin-contribution-catalog'
import type { PluginHostListEntry } from '#shared/plugins/plugin-list-entry'
import { FLOATING_TERMINAL_WORKTREE_ID } from '#shared/workspace/identity/floating-workspace-id'
import type { TreeNode } from '@/lib/files/explorer/file-explorer-types'
import { useFileExplorerHandlers } from './useFileExplorerHandlers'

afterEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.unstubAllGlobals()
})

const noop = (): void => {}
const node = (name: string): TreeNode => ({
  name,
  path: `/notes/${name}`,
  relativePath: name,
  isDirectory: false,
  depth: 0,
  operationOwner: { kind: 'local' }
})
const plugin = (id: string): PluginHostListEntry => ({
  pluginKey: `acme.${id}`,
  name: id,
  publisher: 'acme',
  version: '1.0.0',
  consentFingerprint: null,
  needsReconsent: false,
  isDev: false,
  official: false,
  bundled: false,
  capabilities: [],
  hasWorker: false,
  restarts: 0,
  status: 'idle',
  panels: [],
  commands: [],
  customEditors: [
    {
      id,
      title: id,
      extensions: ['.docx', '.png'],
      filenames: [],
      priority: 'default',
      contentKind: 'bytes'
    }
  ]
})

function renderHandlers(openFile: (file: unknown, options?: object) => string) {
  return renderHook(() =>
    useFileExplorerHandlers({
      activeWorktreeId: FLOATING_TERMINAL_WORKTREE_ID,
      openFile,
      makePreviewFilePermanent: noop,
      toggleDir: noop,
      loadDir: async () => true,
      statPath: async () => ({ isDirectory: false }),
      markPathAsDirectory: noop,
      setSelectedPath: noop
    })
  ).result
}

it('asks on every open once two plugins take a listed file, and opens only with that pick', async () => {
  const openFilePath = vi.fn(async () => true)
  vi.stubGlobal('api', { shell: { openFilePath } })
  const openFile = vi.fn((_file: unknown, _options?: object) => 'tab')
  const list = renderHandlers(openFile)
  const setPlugins = (...ids: string[]) =>
    act(() => usePluginPanelsStore.getState().setPlugins(ids.map(plugin)))

  setPlugins('word')
  act(() => list.current.handleClick(node('plan.docx')))
  act(() => list.current.handleClick(node('shot.png')))
  expect(openFile).toHaveBeenCalledTimes(2)
  expect(list.current.openWithMenu).toBeNull()

  setPlugins('word', 'office')
  for (const name of ['plan.docx', 'shot.png', 'plan.docx']) {
    openFile.mockClear()
    act(() => list.current.handleClick(node(name)))
    expect(openFile).not.toHaveBeenCalled()
    act(() => list.current.openWithMenu?.onPick('acme.word/word'))
    expect(openFile).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ filePath: `/notes/${name}` }),
      expect.objectContaining({ customEditor: 'acme.word/word', preview: true })
    )
    expect(list.current.openWithMenu).toBeNull()
  }

  openFile.mockClear()
  act(() => {
    list.current.handleClick(node('plan.docx'))
    list.current.handleDoubleClick(node('plan.docx'))
  })
  act(() => list.current.openWithMenu?.onPick('system'))
  await waitFor(() =>
    expect(openFilePath).toHaveBeenCalledExactlyOnceWith('/notes/plan.docx', 'local')
  )
  expect(openFile).not.toHaveBeenCalled()

  // Picked from the right-click menu, so nothing is left to ask.
  act(() => list.current.handleClick(node('plan.docx'), 'acme.office/office'))
  expect(openFile).toHaveBeenCalledOnce()
  expect(list.current.openWithMenu).toBeNull()
})
