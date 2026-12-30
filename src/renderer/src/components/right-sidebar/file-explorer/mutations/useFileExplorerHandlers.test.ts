// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '#shared/orca-profiles/constants'
import { FLOATING_TERMINAL_WORKTREE_ID } from '#shared/workspace/identity/floating-workspace-id'
import type { TreeNode } from '@/lib/files/explorer/file-explorer-types'
import { useFileExplorerHandlers } from './useFileExplorerHandlers'

afterEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.unstubAllGlobals()
})

it('opens a listed file with the default app remembered for its format, once per double click', async () => {
  const openFilePath = vi.fn(async () => true)
  vi.stubGlobal('api', { shell: { openFilePath } })
  const openFile = vi.fn(() => 'tab')
  const noop = (): void => {}
  const { result } = renderHook(() =>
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
  )
  const node = (name: string): TreeNode => ({
    name,
    path: `/notes/${name}`,
    relativePath: name,
    isDirectory: false,
    depth: 0,
    operationOwner: { kind: 'local' }
  })

  act(() => result.current.handleClick(node('plan.docx')))
  await waitFor(() => expect(openFile).toHaveBeenCalledOnce())

  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/Users/me'),
      pluginFileOpenChoices: { '.docx': 'system' }
    }
  })
  act(() => {
    result.current.handleClick(node('plan.docx'))
    result.current.handleClick(node('plan.docx'))
    result.current.handleDoubleClick(node('plan.docx'))
  })
  await waitFor(() =>
    expect(openFilePath).toHaveBeenCalledExactlyOnceWith('/notes/plan.docx', 'local')
  )
  expect(openFile).toHaveBeenCalledOnce()
})
